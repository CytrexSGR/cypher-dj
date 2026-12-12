// ANALYZE window, judgement view (POST /proj/analyse {urteil: true}): renders every sounding track of the range and the master once, measures each
// (the 24 loudest tracks at most) and hands the measurements and a copy of the project to project/ear_verdict.ts, which answers the findings. Nothing is
// changed in the project and nothing is heard: the answer says so (`gehoert: false`).
// The run is a job (analysis_job.ts) that outlives the request: `warte_s` answers after that many seconds with the progress (zustand 'laeuft',
// auftrag_id) while the run goes on, `{urteil: true, auftrag_id}` waits for it again, `{stand: true}` only reads the progress and `{abbrechen: true}`
// cancels it and frees the output lock. A job nobody has asked about for 20 minutes cancels itself.
import { AusgabeFehler, type Ausgabe } from './output.ts';
import type { AuftragHandle, AuftragStand } from './analysis_job.ts';
import { STILLE_DB, type AnalyseQuelle } from '../../project/sound_contract.ts';
import type { Teilmessung } from '../../project/sound_measurement.ts';
import type { UrteilAntwort } from '../../project/ear_contract.ts';
import type { UrteilSpur } from '../../project/ear_verdict.ts';
import { MAX_BLOECKE } from '../../project/ear_bloecke.ts';
import { MASKIERUNG_MAX, analysiereVieleImWerk } from './sound_analysis.ts';

export interface UrteilOptionen {
  analysiereViele?: (dateien: (string | null)[], frames: number) => Promise<Teilmessung[]>;
  messungModul?: string;
}
const FELDER = ['urteil', 'von_beat', 'bis_beat', 'takte_je_block', 'ohne_freeze', 'ohne_master', 'warte_s', 'auftrag_id', 'stand', 'abbrechen'];
export const WARTE_S_MAX = 1500;   // below the 1800 s idle limit of an MCP client

/** The answer while the job still runs: the progress and what to do next. */
function laeuftAntwort(s: AuftragStand): UrteilLaeuft {
  return { ...s, zustand: 'laeuft', text: `the analysis is still rendering: ${s.fertig} of ${s.gesamt} parts are done after ${s.laeuft_s} s; ask again with `
    + `auftrag_id ${s.auftrag_id} to keep waiting, or cancel it with abbrechen: true (the output lock is taken until it ends)` };
}
export type UrteilLaeuft = { zustand: 'laeuft'; text: string } & AuftragStand;

export async function urteilLauf(a: Ausgabe, o: UrteilOptionen, d: Record<string, unknown>): Promise<UrteilAntwort | UrteilLaeuft | Record<string, unknown>> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new AusgabeFehler('argument_ungueltig', `unknown field ${k}`);
  const auftraege = a.analyseAuftraege;
  for (const k of ['stand', 'abbrechen'] as const) {
    if (d[k] !== undefined && typeof d[k] !== 'boolean') throw new AusgabeFehler('argument_ungueltig', `${k}: true or false is required`);
  }
  const id = d.auftrag_id;
  if (id !== undefined && !(Number.isInteger(id) && (id as number) >= 1)) {
    throw new AusgabeFehler('argument_ungueltig', 'auftrag_id: a whole number from 1 is required');
  }
  const ws = d.warte_s;
  if (ws !== undefined && !(typeof ws === 'number' && Number.isFinite(ws) && ws >= 0 && ws <= WARTE_S_MAX)) {
    throw new AusgabeFehler('argument_ungueltig', `warte_s: a number of seconds from 0 to ${WARTE_S_MAX} is required`);
  }
  const warteMs = ws === undefined ? undefined : (ws as number) * 1000;
  // cancel: ends the run (its renders are killed, the lock is released) and answers when it has ended
  if (d.abbrechen === true) {
    const s = auftraege.breche('caller');
    if (!s) throw new AusgabeFehler('kein_auftrag', 'no analysis is running');
    await Promise.race([auftraege.ende(), new Promise((ok) => setTimeout(ok, 30_000).unref())]);
    return { zustand: 'abgebrochen', ...(auftraege.lies(s.auftrag_id) ?? s), text: 'the analysis was cancelled; the output lock is free' };
  }
  // progress only
  if (d.stand === true) {
    const s = auftraege.lies(id as number | undefined);
    if (!s) return { zustand: 'keiner', text: 'no analysis job is known (none was started since the server began, or it is another auftrag_id)' };
    if (s.zustand === 'laeuft') return laeuftAntwort(s);
    return { ...s, text: `the job is ${s.zustand}; ask with auftrag_id ${s.auftrag_id} and warte_s 0 for its answer` };
  }
  // wait for a job that runs already
  if (id !== undefined) {
    const r = await auftraege.warte(id as number, warteMs);
    if (!r) throw new AusgabeFehler('kein_auftrag', `there is no analysis job ${id as number}`);
    return r.ergebnis === undefined ? laeuftAntwort(r.stand) : r.ergebnis as UrteilAntwort;
  }
  if (d.urteil !== true) throw new AusgabeFehler('argument_ungueltig', 'urteil: true is required');
  const start = await urteilStart(a, o, d);
  const r = await auftraege.warte(start.auftrag_id, warteMs);
  return r!.ergebnis === undefined ? laeuftAntwort(r!.stand) : r!.ergebnis as UrteilAntwort;
}

/** Checks the request and starts the job (the checks that need no lock come first, so a bad request never takes the lock). */
async function urteilStart(a: Ausgabe, o: UrteilOptionen, d: Record<string, unknown>): Promise<AuftragStand> {
  if (d.ohne_freeze !== undefined && typeof d.ohne_freeze !== 'boolean') {
    throw new AusgabeFehler('argument_ungueltig', 'ohne_freeze: true or false is required');
  }
  if (d.ohne_master !== undefined && typeof d.ohne_master !== 'boolean') {
    throw new AusgabeFehler('argument_ungueltig', 'ohne_master: true or false is required');
  }
  const tj = d.takte_je_block;
  if (tj !== undefined && !(Number.isInteger(tj) && (tj as number) >= 1 && (tj as number) <= MAX_BLOECKE)) {
    throw new AusgabeFehler('argument_ungueltig', `takte_je_block: an integer from 1 to ${MAX_BLOECKE} (bars per section) is required`);
  }
  const pre = a.analyseVorpruefung({ quelle: { art: 'master' }, von_beat: d.von_beat, bis_beat: d.bis_beat });
  const mod = await import('../../project/ear_verdict.ts');
  return a.analyseAuftraege.starte('urteil', (h) => urteilRechne(a, o, d, pre, mod, h));
}

async function urteilRechne(a: Ausgabe, o: UrteilOptionen, d: Record<string, unknown>, pre: ReturnType<Ausgabe['analyseVorpruefung']>,
  mod: typeof import('../../project/ear_verdict.ts'), h: AuftragHandle): Promise<UrteilAntwort> {
  const takteJeBlock = d.takte_je_block as number | undefined;
  const spuren = a.klingendeSpuren(pre.von, pre.bis);
  const t0 = Date.now();
  const quellen: AnalyseQuelle[] = [...spuren.map((s): AnalyseQuelle => ({ art: 'spur', id: s.id })), { art: 'master' }];
  const antwort = await a.rendereStreifen(quellen, pre.von, pre.bis, d.ohne_freeze === true, async (r) => {
    // the project is copied before the first await: the answer belongs to the rev that was rendered
    const p = structuredClone(r.projekt);
    const teile = r.teile.map((t, i) => ({ t, s: spuren[i] as (typeof spuren)[number] | undefined }));
    const klingt = teile.filter((x): x is { t: Extract<typeof x.t, { datei: string }>; s: typeof x.s } => 'datei' in x.t && x.t.spitze_db > STILLE_DB);
    const master = klingt.find((x) => !x.s) ?? null;
    const tracks = klingt.filter((x) => x.s);
    const begrenzt = tracks.length > MASKIERUNG_MAX;
    const gewaehlt = [...tracks].sort((x, y) => y.t.spitze_db - x.t.spitze_db).slice(0, MASKIERUNG_MAX);
    const liste = master ? [master, ...gewaehlt] : gewaehlt;
    let ms: Teilmessung[] = [];
    if (liste.length) {
      const frames = Math.min(...liste.map((x) => x.t.frames));
      try {
        ms = await (o.analysiereViele ?? ((f, n) => analysiereVieleImWerk(f, n, o.messungModul)))(liste.map((x) => x.t.datei), frames);
      } catch (e) {
        if (e instanceof AusgabeFehler) throw e;
        throw new AusgabeFehler('render_fehler', 'the analysis failed', (e as Error)?.message ?? String(e));
      }
    }
    const von = (x: unknown): Teilmessung | null => { const i = liste.findIndex((y) => y === x); return i < 0 ? null : ms[i]; };
    const eing: UrteilSpur[] = spuren.map((s) => ({ id: s.id, name: s.name, messung: von(gewaehlt.find((g) => g.s === s)) }));
    return mod.urteil({ projekt: p, von: pre.von, bis: pre.bis, takteJeBlock, spuren: eing, master: von(master), begrenzt, rev: r.rev });
  }, { ohneMaster: d.ohne_master === true, parallel: true, signal: h.signal, gesamt: h.gesamt, teilFertig: h.teilFertig });
  a.protokolliere({ typ: 'proj_analyse', urteil: true, von_beat: pre.von, bis_beat: pre.bis, anzahl: antwort.anzahl, befunde: antwort.befunde.length,
    ms: Date.now() - t0 });
  return { ...antwort, ...(d.ohne_master === true ? { messpunkt: 'vor_master' as const } : {}), rechenzeit_s: Math.round((Date.now() - t0) / 100) / 10 };
}
