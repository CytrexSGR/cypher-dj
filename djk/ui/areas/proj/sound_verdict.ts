// ANALYZE window, judgement view (POST /proj/analyse {urteil: true}): renders every sounding track of the range and the master once, measures each
// (the 24 loudest tracks at most) and hands the measurements and a copy of the project to project/ear_verdict.ts, which answers the findings. Nothing is
// changed in the project and nothing is heard: the answer says so (`gehoert: false`).
import { AusgabeFehler, type Ausgabe } from './output.ts';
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
const FELDER = ['urteil', 'von_beat', 'bis_beat', 'takte_je_block', 'ohne_freeze', 'ohne_master'];

export async function urteilLauf(a: Ausgabe, o: UrteilOptionen, d: Record<string, unknown>): Promise<UrteilAntwort> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new AusgabeFehler('argument_ungueltig', `unknown field ${k}`);
  if (d.urteil !== true) throw new AusgabeFehler('argument_ungueltig', 'urteil: true is required');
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
  const takteJeBlock = tj as number | undefined;
  const pre = a.analyseVorpruefung({ quelle: { art: 'master' }, von_beat: d.von_beat, bis_beat: d.bis_beat });
  const spuren = a.klingendeSpuren(pre.von, pre.bis);
  const mod = await import('../../project/ear_verdict.ts');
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
  }, { ohneMaster: d.ohne_master === true });
  a.protokolliere({ typ: 'proj_analyse', urteil: true, von_beat: pre.von, bis_beat: pre.bis, anzahl: antwort.anzahl, befunde: antwort.befunde.length,
    ms: Date.now() - t0 });
  return { ...antwort, ...(d.ohne_master === true ? { messpunkt: 'vor_master' as const } : {}), rechenzeit_s: Math.round((Date.now() - t0) / 100) / 10 };
}
