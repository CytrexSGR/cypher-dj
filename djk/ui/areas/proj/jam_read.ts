// Studio jam stage 2: a take of jam.jsonl or a scene order as the list of states the song draft is built from (plan E2).
import type { Projekt } from '../../project/model.ts';
import { standVon, type JamStand } from '../../project/jam_state.ts';
import { leseZeilen, type JamQuelleAutor } from './jam_log.ts';

// `takt` is a 1-based jam bar. `loop_takte: 0` in a strudel state of a scene order means "decided by the evaluation" (filled in by the builder).
export type EntwurfStand = { takt: number; spur: string; stand: JamStand; quelle?: string; bezeichnung?: string };
export type EntwurfQuelle = { takte: number; tempo_bpm: number; staende: EntwurfStand[]; szenen: { takt: number; name: string }[] };
export type Laufend = { take: number; takt: number };
export type TakeInfo = { take: number; zeit: string; takte: number; wer: JamQuelleAutor[]; laeuft: boolean };

const MODUL_TAKTE_FEHLT = 4;
const objekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const takt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1;

function standOk(x: unknown): x is JamStand {
  if (!objekt(x)) return false;
  if (x.quelle === 'stumm') return true;
  // the loop is a multiple of 1/16 bar (a hand loop need not be whole bars); the phase is in bars and may be fractional too
  const schleife = typeof x.loop_takte === 'number' && x.loop_takte > 0 && Math.abs(x.loop_takte * 16 - Math.round(x.loop_takte * 16)) < 1e-9
    && typeof x.phase_takte === 'number' && Number.isFinite(x.phase_takte) && x.phase_takte >= 0;
  if (x.quelle === 'strudel') return typeof x.code === 'string' && schleife;
  return x.quelle === 'hand' && Array.isArray(x.noten) && schleife;
}

type Gelesen = {
  take: number; zeit: string; tempo: number; kopf: EntwurfStand[]; zeilen: EntwurfStand[]; szenen: { takt: number; name: string }[];
  letzter: number; ende: number | null;
};

// All takes of the file by number, in file order. A take number written twice starts anew with its later head; lines of a take with no head are ignored.
function lese(ordner: string): Gelesen[] {
  const m = new Map<number, Gelesen>();
  for (const z of leseZeilen(ordner).zeilen) {
    if (!takt(z.take)) continue;
    if (z.art === 'take') {
      const kopf: EntwurfStand[] = [];
      for (const s of Array.isArray(z.spuren) ? z.spuren : []) {
        if (objekt(s) && typeof s.id === 'string' && standOk(s.stand)) kopf.push({ takt: 1, spur: s.id, stand: s.stand });
      }
      m.delete(z.take);
      m.set(z.take, {
        take: z.take, zeit: typeof z.zeit === 'string' ? z.zeit : '', tempo: typeof z.tempo === 'number' ? z.tempo : 120,
        kopf, zeilen: [], szenen: [], letzter: 1, ende: null,
      });
      continue;
    }
    const g = m.get(z.take);
    if (!g) continue;
    if (z.art === 'ende') { if (takt(z.takte)) g.ende = z.takte; continue; }
    if (!takt(z.takt)) continue;
    if (z.art === 'stand') {
      if (typeof z.spur !== 'string' || !standOk(z.stand)) continue;
      g.zeilen.push({
        takt: z.takt, spur: z.spur, stand: z.stand, quelle: z.quelle === 'andreas' ? 'andreas' : 'cypher',
        ...(typeof z.bezeichnung === 'string' ? { bezeichnung: z.bezeichnung } : {}),
      });
    } else if (z.art === 'szene') {
      if (typeof z.name !== 'string') continue;
      g.szenen.push({ takt: z.takt, name: z.name });
    } else if (z.art !== 'tempo') continue;
    g.letzter = Math.max(g.letzter, z.takt);
  }
  return [...m.values()];
}

// The end bar (QD7): the end line; a running take the given bar; else the last line's bar plus the module length.
function endeVon(g: Gelesen, modulTakte: number, laufend?: Laufend): number {
  if (laufend && laufend.take === g.take && takt(laufend.takt)) return laufend.takt;
  return g.ende ?? g.letzter + modulTakte;
}

// The takes of the log, newest last. `wer`: who wrote the `stand` lines (andreas first). `modulTakte`: the module length in bars for a take without end.
export function takeListe(ordner: string, laufend?: Laufend, modulTakte = MODUL_TAKTE_FEHLT): TakeInfo[] {
  return lese(ordner).map((g) => ({
    take: g.take, zeit: g.zeit, takte: endeVon(g, modulTakte, laufend),
    wer: (['andreas', 'cypher'] as const).filter((w) => g.zeilen.some((s) => s.quelle === w)),
    laeuft: laufend?.take === g.take,
  }));
}

// One take as a source for the builder: the head states at bar 1, then the `stand` lines in file order, of one track and one bar only the last
// (it replaces the head state too). Lines beyond the end are dropped. `szenen` are kept as written (equal bars are the builder's to merge).
export function leseTake(ordner: string, take: number, modulTakte: number, laufend?: Laufend): EntwurfQuelle | null {
  const g = lese(ordner).find((x) => x.take === take);
  if (!g) return null;
  const takte = endeVon(g, modulTakte, laufend);
  const alle = [...g.kopf, ...g.zeilen].filter((s) => s.takt <= takte);
  const letzte = new Map<string, number>();
  alle.forEach((s, i) => letzte.set(`${s.spur}\n${s.takt}`, i));
  const staende = alle.filter((s, i) => letzte.get(`${s.spur}\n${s.takt}`) === i).sort((a, b) => a.takt - b.takt);
  return { takte, tempo_bpm: g.tempo, staende, szenen: g.szenen.filter((s) => s.takt <= takte) };
}

// QD8: scenes play one after the other; an entry is a name (it gets `takte` bars) or {szene, takte}. Scene i starts where scene i-1 ended.
// Consecutive entries of the same name are one section (one marker at its first bar). A track a scene does not name keeps its state;
// before its first scene it plays what it plays in the module.
export type SzenenEintrag = string | { szene: string; takte: number };
export function szenenFolge(p: Projekt, eintraege: SzenenEintrag[], takte: number): EntwurfQuelle | { grund: 'szene_unbekannt'; text: string; name: string } {
  const liste = p.werkbank?.jam_szenen ?? [];
  const szenen = [];
  let start = 1;
  for (const e of eintraege) {
    const n = typeof e === 'string' ? e : e.szene;
    const s = liste.find((x) => x.name === n);
    if (!s) return { grund: 'szene_unbekannt', text: 'no jam scene of that name in the module', name: n };
    const laenge = typeof e === 'string' ? takte : e.takte;
    szenen.push({ s, t: start });
    start += laenge;
  }
  const staende: EntwurfStand[] = p.spuren.map((s) => ({ takt: 1, spur: s.id, stand: standVon(s, 0, s.mute) }));
  const eigene = new Set(p.spuren.map((s) => s.id));
  for (const { s, t } of szenen) {
    for (const [spur, st] of Object.entries(s.spuren)) {
      if (!eigene.has(spur)) continue;
      const stand: JamStand = st.quelle === 'strudel' ? { quelle: 'strudel', code: st.code, loop_takte: 0, phase_takte: 0 }
        : st.quelle === 'hand' ? { quelle: 'hand', noten: st.noten, loop_takte: st.loop_takte, phase_takte: 0 } : { quelle: 'stumm' };
      const alt = staende.findIndex((x) => x.spur === spur && x.takt === t);
      if (alt >= 0) staende.splice(alt, 1);
      staende.push({ takt: t, spur, stand });
    }
  }
  staende.sort((a, b) => a.takt - b.takt);
  const marker = szenen.filter((x, i) => i === 0 || szenen[i - 1].s.name !== x.s.name).map((x) => ({ takt: x.t, name: x.s.name }));
  return { takte: start - 1, tempo_bpm: p.tempo_bpm, staende, szenen: marker };
}
