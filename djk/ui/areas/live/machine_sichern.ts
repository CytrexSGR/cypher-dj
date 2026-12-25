// The box backup of a machine (workbench module with a copy of it): TO STUDIO builds one from a placed machine, and the server builds one for every machine
// that a command list removes from the live container (a place swap, maschine_leeren, a cleanup of leftovers), so removing a machine is never the loss of its
// patterns (the same rule as Clear module in leeren.ts). The module holds the machine at its place 1; the live container is not changed.
import { maschineAlsModul, type BefehlsKontext } from '../../project/machine_module.ts';
import { TYP_WORT } from '../../project/machine_arrangement.ts';
import { ownMachineName } from '../../project/machine_name.ts';
import { platzVonGruppe, neuesProjekt, type Gruppe, type Herkunft, type Projekt, type Spur } from '../../project/model.ts';
import { BefehlFehler } from '../../project/commands.ts';
import type { ProjZugang } from '../proj/area.ts';
import type { Hinweis } from '../proj/session_helpers.ts';
import { maschineAm } from './machine_am.ts';
import type { PlatzNr } from './machine_arg.ts';
import fs from 'node:fs';

export interface SichernHost {
  kontext(): BefehlsKontext;
  zugang: Pick<ProjZugang, 'legeModul' | 'speichereProjekt' | 'projektOrdner' | 'projektListe'>;
  grenze?: number;   // the most "(removed)" boxes that may exist; absent = MAX_ENTFERNT_BOXEN
  nurLive(bereich: string, s: Spur): Record<string, number>;   // the knob values only turned live (the project does not hold them)
  unchanged?(p: Projekt, g: Gruppe): boolean;   // still exactly what a box, module or scene brought (machine_origin.ts): it needs no backup
  log?(o: Record<string, unknown>): void;
}

// The backup boxes of removed machines pile up (every swap of a machine with patterns leaves one), so there is a cap. At the cap no further box is made and
// nothing is deleted (a box is the user's data): the change goes on with the hint maschine_nicht_gesichert / box_grenze, and undo brings the machine back.
export const MAX_ENTFERNT_BOXEN = 32;
export const REMOVED_BOX = /\(removed( \d+)?\)$/;

// A box name that is free: `<base> (removed)`, then `<base> (removed 2)`, `(removed 3)` ... The base is cut so that the suffix always fits into 64 characters.
export function freierBoxName(basis: string, belegt: ReadonlySet<string>): string {
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? ' (removed)' : ` (removed ${i})`;
    const name = `${basis.slice(0, 64 - suffix.length).trimEnd()}${suffix}`;
    if (!belegt.has(name)) return name;
  }
}

const mitglieder = (p: Projekt, g: Gruppe): Spur[] => p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);

// A copy of `p` in which the valid live knob values of `spuren` are device values (the live map is not part of the project, so SAVE BOX would lose them)
function mitLiveWerten(h: SichernHost, bereich: string, p: Projekt, spuren: Spur[]): Projekt {
  const q = structuredClone(p);
  for (const s of spuren) {
    const live = h.nurLive(bereich, s);
    const g = q.spuren.find((x) => x.id === s.id)?.geraet as { parameter?: Record<string, number> } | undefined;
    if (!g || Object.keys(live).length === 0) continue;
    g.parameter = { ...(g.parameter ?? {}), ...live };
  }
  return q;
}

// The empty workbench module a box is built in (not stored).
function blankModule(name: string): Projekt {
  const p = neuesProjekt(name);
  p.werkbank = { schema: 1 }; p.loop = { an: true, von_beat: 0, bis_beat: 16 };
  return p;
}

/** The box of the machine on `platz` with the knob values as they sound now, in memory: CUE renders one of its patterns (areas/cue). */
export function cueKopie(h: SichernHost, bereich: string, live: Projekt, platz: number, quelle: Herkunft): Projekt {
  const e = maschineAm(live, platz as PlatzNr);
  if (!e) throw new BefehlFehler('maschine_fehlt', `place ${platz} holds no machine`);
  return boxVonPlatz(mitLiveWerten(h, bereich, live, e.spuren), platz, h.kontext(), quelle);
}

/** The machine on `platz` of the live container in box format, in memory (a live scene stores it). */
export function boxVonPlatz(live: Projekt, platz: number, kontext: BefehlsKontext, quelle: Herkunft): Projekt {
  return maschineAlsModul(blankModule('scene'), live, platz, { kontext, quelle });
}

// A NEW workbench module with a copy of the machine group `gruppeId` (placed or not) and the live tempo. The commands run on a stand-in module first, so a
// refusal leaves no folder behind. Throws BefehlFehler (maschine_fehlt, routing_grenze, ...) and leaves nothing half made.
export function maschineAlsBox(h: SichernHost, bereich: string, p: Projekt, gruppeId: string, name: string, quelle: Herkunft): { slug: string; name: string } {
  const g = (p.gruppen ?? []).find((x) => x.id === gruppeId && x.maschine);
  if (!g) throw new BefehlFehler('maschine_fehlt', `group ${gruppeId} is no machine`);
  const kontext = h.kontext();
  const quell = mitLiveWerten(h, bereich, p, mitglieder(p, g));
  let platz = platzVonGruppe(quell, g.id);
  if (platz === null) { quell.plaetze = [{ typ: 'maschine', gruppe: g.id }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]; platz = 1; }   // a parked machine: the copy sits on place 1
  maschineAlsModul(blankModule(name), quell, platz, { kontext, quelle });
  const { slug, projekt: leer } = h.zugang.legeModul(name);
  try { h.zugang.speichereProjekt(slug, maschineAlsModul(leer, quell, platz, { kontext, quelle })); } catch (x) {
    // the folder was just made empty by legeModul: a failed save leaves no half module behind
    try { fs.rmSync(h.zugang.projektOrdner(slug), { recursive: true, force: true }); } catch { /* the original failure is the one to report */ }
    throw x;
  }
  return { slug, name };
}

// The machine groups `alt` holds that `neu` does not, and that carry at least one pattern: what a command list takes away
export function entfernteMaschinen(alt: Projekt, neu: Projekt): Gruppe[] {
  const da = new Set((neu.gruppen ?? []).map((g) => g.id));
  return (alt.gruppen ?? []).filter((g) => g.maschine && !da.has(g.id) && mitglieder(alt, g).some((s) => s.mzellen!.some((z) => z !== null && z !== undefined)));
}

// The hook of the session (ProjSitzung.maschinenSichern): one box per machine the change takes away. A failed backup is logged and the change goes on
// (undo brings the machine back; the same as Clear module); the answer carries one hint per box.
export function sichereEntfernte(h: SichernHost, bereich: string, alt: Projekt, neu: Projekt, quelle: Herkunft): Hinweis[] {
  const weg = entfernteMaschinen(alt, neu).filter((g) => !h.unchanged?.(alt, g));
  if (weg.length === 0) return [];   // the common case (every live change calls this hook): no folder is read
  const aus: Hinweis[] = [];
  const namen = new Set<string>();
  let anzahl = 0;
  let listeFehler: Error | null = null;
  try {
    for (const e of h.zugang.projektListe()) {
      if (e.fehler !== undefined || !e.werkbank) continue;
      namen.add(e.name);
      if (REMOVED_BOX.test(e.name)) anzahl++;
    }
  } catch (e) { listeFehler = e as Error; }   // an unreadable folder must not fail the change: every removed machine is then reported as not backed up
  const grenze = h.grenze ?? MAX_ENTFERNT_BOXEN;
  for (const g of weg) {
    try {
      if (listeFehler) throw listeFehler;
      if (anzahl >= grenze) {
        throw new BefehlFehler('box_grenze', `there are already ${anzahl} boxes of removed machines (the limit is ${grenze})`);
      }
      const name = freierBoxName(ownMachineName(g.name, g.maschine!.typ) ?? `${g.name} ${TYP_WORT[g.maschine!.typ] ?? g.maschine!.typ}`, namen);
      const r = maschineAlsBox(h, bereich, alt, g.id, name, quelle);
      namen.add(r.name); anzahl++;
      aus.push({ index: 0, hinweis: 'maschine_gesichert', gruppe_id: g.id, box: r.slug, name: r.name,
        text: `the machine ${g.name} was removed; its patterns are kept in the box ${r.name}` });
    } catch (e) {
      h.log?.({ typ: 'maschine_sichern_fehler', gruppe_id: g.id, fehler: (e as Error).message });
      aus.push({ index: 0, hinweis: 'maschine_nicht_gesichert', gruppe_id: g.id, grund: (e as { grund?: string }).grund ?? 'fehler',
        text: `the machine ${g.name} was removed without a box (${(e as Error).message}); undo brings it back` });
    }
  }
  return aus;
}

// The boxes of the hints `maschine_gesichert` go again: a change that was refused after its backup must not leave them (a retry makes them anew).
// Only folders this very change made are named there. Not found or not removable is no error.
export function verwirfBoxen(h: SichernHost, hinweise: Hinweis[]): void {
  for (const x of hinweise) {
    if (x.hinweis !== 'maschine_gesichert' || typeof x.box !== 'string') continue;
    try { fs.rmSync(h.zugang.projektOrdner(x.box), { recursive: true, force: true }); } catch (e) {
      h.log?.({ typ: 'maschine_sichern_verwerfen_fehler', box: x.box, fehler: (e as Error).message });
    }
  }
}
