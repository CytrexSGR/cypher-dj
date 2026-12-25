// Groovebox plan 1 task 5: the strips of a machine exist from its creation, so no live strip write is ever structural (a playback load).
// A machine gets, in this order: on every unit track and on the group (the master column) the three stages DIST (`saett`), PCF (`eq`), COMP (`komp`),
// all off, and ONE return with the tempo-synchronous delay (graph fx-delay-sync), owned by the group in a live container (named `DELAY <platz>`),
// the return `DELAY` without an owner in a workbench module. Nothing is sent into the return, so it is silent. `kanalAnlegen` writes into a draft
// (machine_neu, TO DECK); `kanalAnlegenBefehle` returns the same as a command list for a project that already holds the machine (the migration of
// old projects). Both are idempotent: what is there is kept, only the missing stages and the missing return are made.
// An `rb338` machine gets them on its 2 units and on the group (3 x 3 stages, 1 return). A `takt16` machine gets the 3 stages on the group ONLY and the
// one return: it has 16 tracks, and 3 x 17 stages would use up the 32 `saett` slots of the project with the second one (ins_voll). Its track strip
// carries MIX, PAN, DELAY send and MUTE only (no stage); the TAKT voice has its own filter and drive. The master column needs the group stages.
// A free box (`frei`) gets the group stages, the return and the 3 stages on each of its RB-338 tracks; none on a Cypher Modular track.
import { LOOP_DELAY } from './commands_loopdeck.ts';
import { BefehlFehler, PRO_BEFEHL, type Kontext } from './commands_helpers.ts';
import type { Gruppe, Insert, Projekt, Return, Spur } from './model.ts';
import { istRbGeraet } from './model_types.ts';

export type Befehl = Record<string, unknown>;
export type Strang = Spur | Gruppe;

// the order of the three managed stages in a chain
export const RANG = { saett: 0, eq: 1, komp: 2 } as const;
export type StufenArt = keyof typeof RANG;
const STUFEN = ['saett', 'eq', 'komp'] as const;
// PCF = band 1 of the eq stage: mode lp|bp|hp = band type 4|6|3, reso 0..1 = b1/q 0.5 + 11.5 * reso; the neutral setting of a new stage (it is off)
export const PCF_TYP = { lp: 4, bp: 6, hp: 3 } as const;
export const PCF_Q_MIN = 0.5, PCF_Q_SPANNE = 11.5;
export const PCF_VORGABE = { an: false, modus: 'lp' as 'lp' | 'bp' | 'hp', freq: 2000, reso: 0.2 };
const PCF_WERTE = { 'b1/an': 1, 'b1/typ': PCF_TYP[PCF_VORGABE.modus], 'b1/freq': PCF_VORGABE.freq, 'b1/q': PCF_Q_MIN + PCF_Q_SPANNE * PCF_VORGABE.reso };

export const hatDelay = (r: Return): boolean => (r.inserts ?? []).some((i) => i.art === 'bk' && i.graph === LOOP_DELAY.graph);
// the DELAY return of the machine: owned by its group in a live container, the return `DELAY` in a workbench module
export function delayReturn(p: Projekt, g: Gruppe): Return | undefined {
  return (p.returns ?? []).find((r) => hatDelay(r) && (p.live ? r.gruppe === g.id : r.name === 'DELAY'));
}
// where a new stage of `art` goes: before the first managed stage that comes later in the order, else at the end of the chain. A DUCK stage
// (machine_room.ts, a compressor too) is none of the three and stays last.
export function stufenPos(inserts: readonly Pick<Insert, 'art' | 'duck'>[], art: StufenArt): number {
  const i = inserts.findIndex((x) => x.duck !== undefined || (x.art in RANG && RANG[x.art as StufenArt] > RANG[art]));
  return i < 0 ? inserts.length : i;
}
function platzDerGruppe(p: Projekt, g: Gruppe): number {
  const i = (p.plaetze ?? []).findIndex((x) => 'gruppe' in x && x.gruppe === g.id);
  return i < 0 ? 1 : i + 1;
}

// A full pool never stops a machine: a stage or the return that does not fit is left out (and listed), the strip makes it on demand later
const VOLL = ['ins_voll', 'kette_voll', 'routing_grenze'];

// The graph of the DELAY return is not in the graph folder (insert_setzen: `graph: unknown graph <name>`): like a full pool, the return is left out
const graphFehlt = (e: BefehlFehler): boolean => e.grund === 'argument_ungueltig' && e.detail.startsWith(`graph: unknown graph ${LOOP_DELAY.graph}`);

/** Makes the missing stages and the missing return of the machine group `g` in the draft `p`; `tu` applies one command to `p` (the caller records it
 *  or not). `platz` names the return; without it the place the group sits on is used (1 in a module or for a group not yet placed). A stage or the
 *  return that does not fit (`ins_voll`, `kette_voll`, `routing_grenze`, or the delay graph is unknown) is left out and listed in the answer
 *  (`saett M1.1`, `delay`); `tu` must throw before it records anything for a refused command. */
export function kanalAnlegen(p: Projekt, g: Gruppe, tu: (b: Befehl) => void, platz: number = platzDerGruppe(p, g)): string[] {
  const typ = g.maschine?.typ;
  if (typ !== 'rb338' && typ !== 'takt16' && typ !== 'lowline' && typ !== 'rawline' && typ !== 'frei') return [];
  const ausgelassen: string[] = [];
  // a takt16, lowline or rawline track gets no stage; a free box gets them on its RB-338 tracks only (a Cypher Modular track has its own filter and drive)
  const spuren = typ === 'rb338' ? p.spuren.filter((s) => s.ausgang?.id === g.id)
    : typ === 'frei' ? p.spuren.filter((s) => s.ausgang?.id === g.id && istRbGeraet(s.geraet)) : [];
  const strang = (id: string): Strang => p.spuren.find((s) => s.id === id) ?? p.gruppen!.find((x) => x.id === id)!;
  for (const id of [...spuren.map((s) => s.id), g.id]) {
    for (const art of STUFEN) {
      if ((strang(id).inserts ?? []).some((i) => i.art === art && i.duck === undefined)) continue;
      const pos = stufenPos(strang(id).inserts ?? [], art);
      try { tu({ befehl: 'insert_setzen', strang_id: id, pos, art, ...(art === 'eq' ? { werte: { ...PCF_WERTE } } : {}) }); } catch (e) {
        if (!(e instanceof BefehlFehler) || !VOLL.includes(e.grund)) throw e;
        ausgelassen.push(`${art} ${strang(id).name}`);
        continue;
      }
      tu({ befehl: 'insert_an', insert_id: strang(id).inserts![pos].id, an: false });
    }
  }
  if (!delayReturn(p, g)) {
    const vorher = structuredClone(p.returns);
    try {
      tu({ befehl: 'return_neu', name: p.live ? `DELAY ${platz}` : 'DELAY', ...(p.live ? { gruppe_id: g.id } : {}),
        effekt: { graph: LOOP_DELAY.graph, werte: { ...LOOP_DELAY.werte } } });
    } catch (e) {
      if (!(e instanceof BefehlFehler) || !(VOLL.includes(e.grund) || graphFehlt(e))) throw e;
      if (vorher === undefined) delete p.returns; else p.returns = vorher;   // a return whose stage did not fit is not kept
      ausgelassen.push('delay');
    }
  }
  return ausgelassen;
}

/** The commands `kanalAnlegen` would run for the machine group `g` of `p`, in order; `p` is not changed. They run against `p` unchanged (the stage ids
 *  they name are the ones the id generator gives in this order). An empty list means the machine is complete (or nothing more fits). */
export function kanalAnlegenBefehle(p: Projekt, g: Gruppe, ctx: Kontext = { quelle: 'andreas' }, platz?: number): Befehl[] {
  const d = structuredClone(p);
  const dg = d.gruppen!.find((x) => x.id === g.id)!;
  const out: Befehl[] = [];
  kanalAnlegen(d, dg, (b) => { PRO_BEFEHL[b.befehl as string](d, b, ctx); out.push(b); }, platz);
  return out;
}

/** What a machine group lacks of its strips and cannot get now because a pool is full, as `kanalAnlegen` lists it; `p` is not changed. */
export function kanalAusgelassen(p: Projekt, g: Gruppe, ctx: Kontext = { quelle: 'andreas' }): string[] {
  const d = structuredClone(p);
  return kanalAnlegen(d, d.gruppen!.find((x) => x.id === g.id)!, (b) => { PRO_BEFEHL[b.befehl as string](d, b, ctx); });
}
