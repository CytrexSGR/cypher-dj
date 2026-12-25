// FIND MIX: offline master renders of whole project models. Each model (the project as it is, or a union model with candidate changes switched on) is
// written as its own playback file and rendered once under the analysis lock of Ausgabe.analyseLauf (shared with output.ts, which stays as it is).
// The open project is never changed and every playback file is deleted after its render.
import fs from 'node:fs';
import type { Projekt } from '../../project/model.ts';
import { sucheSpur } from '../../project/model.ts';
import { pfadVonGruppe, reglerAusProjekt, schluesselPlan, schluesselReturns } from '../../project/render.ts';
import { haltePlayback } from '../../project/playback.ts';
import {
  AusgabeFehler, STILLE_DB, belegteSpuren, exportSicht, gruppeStummImMix, hatLane, mitgliederVon, ohneFremdeLanen, reglerEinzeln, reglerGruppe,
  reglerReturn, returnGespeist, returnStummImMix, stummImMix, type Ausgabe,
} from './output.ts';
import type { ProjZugang } from './area.ts';

export const MAX_MIX_MODELLE = 4;
export type MixTeil = { datei: string; spitze_db: number; frames: number } | { stumm: true };
export type MixStreifenWahl = { art: 'spur' | 'gruppe' | 'return'; id: string } | null;
type Render = (name: string, regler: Record<string, number>, nrW: number, nurSchluessel?: string[], trockenAus?: boolean)
  => Promise<{ datei: string; spitze_db: number; frames: number }>;

/** One strip of the model `m` as rendereStreifen renders it (a track, a group or a return alone through the chain it has in `m`). null: the model has
 *  no such strip; `{stumm: true}`: the mix silences it or nothing plays in the range. `wnr` is the loaded playback of the whole model. */
async function rendereEinStreifen(
  zugang: Pick<ProjZugang, 'schreibeWiedergabe' | 'maschinenLauf'>, m: Projekt, wnr: number, x: NonNullable<MixStreifenWahl>, name: string,
  von: number, bis: number, render: Render): Promise<MixTeil | null> {
  const fertig = (r: { datei: string; spitze_db: number; frames: number }): MixTeil => (r.spitze_db <= STILLE_DB ? { stumm: true } : r);
  const einzeln = async <T>(
    s: Parameters<typeof ohneFremdeLanen>[1], behalte: Parameters<typeof ohneFremdeLanen>[2], f: (nr: number) => Promise<T>,
  ): Promise<T> => {
    const q = ohneFremdeLanen(m, s, behalte), w = q ? zugang.schreibeWiedergabe(q) : null;
    try { return await f(w?.nr ?? wnr); } finally { if (w) fs.rmSync(w.datei, { force: true }); }
  };
  if (x.art === 'spur') {
    const s = sucheSpur(m, x.id);
    if (!s) return null;
    if ((stummImMix(m, s) && !hatLane(s)) || !belegteSpuren(m, von, bis, zugang.maschinenLauf?.()).includes(s)) return { stumm: true };
    const sl = schluesselPlan(m, s);
    return fertig(await einzeln(s, sl.spuren, (nr) => render(`${name}-spur-${s.nr}`, reglerEinzeln(s, m), nr, sl.ids)));
  }
  if (x.art === 'gruppe') {
    const g = (m.gruppen ?? []).find((y) => y.id === x.id);
    if (!g) return null;
    const mit = mitgliederVon(m, g);
    if (gruppeStummImMix(m, g) || mit.every((y) => stummImMix(m, y) && !hatLane(y))) return { stumm: true };
    const sl = schluesselPlan(m, pfadVonGruppe(m, g));
    return fertig(await einzeln(mit[0], [...mit.slice(1), ...sl.spuren], (nr) => render(`${name}-gruppe-${g.nr}`, reglerGruppe(g, m), nr, sl.ids)));
  }
  const r = (m.returns ?? []).find((y) => y.id === x.id);
  if (!r) return null;
  if (returnStummImMix(m, r) || !returnGespeist(m, r)) return { stumm: true };
  return fertig(await render(`${name}-return-${r.nr}`, reglerReturn(r, m), wnr, schluesselReturns(m, r).map((y) => `ret/${y.nr}`), true));
}

/** Renders the master of every model in `modelle` (1 to MAX_MIX_MODELLE) over [von, bis) and hands the WAVs to `nimm` while they exist. A master that
 *  renders to silence is `{stumm: true}`. `streifen` (one entry per model, slice 2) asks for a strip of each model as well; `streifenA` (also one entry per
 *  model) asks for a strip of model 0 for each model: the same strip as the candidate touches, to measure against. A strip the model does not have is null;
 *  without `streifen` both results are `[]`. */
export async function rendereMixVarianten<T>(a: Ausgabe, zugang: Pick<ProjZugang, 'schreibeWiedergabe' | 'maschinenLauf' | 'arbeitsordner'>,
  modelle: readonly Projekt[], von: number, bis: number,
  nimm: (r: { rev: number; slug: string; teile: MixTeil[]; streifen: (MixTeil | null)[]; streifenA: (MixTeil | null)[] }) => Promise<T>,
  streifen?: readonly MixStreifenWahl[], streifenA?: readonly MixStreifenWahl[]): Promise<T> {
  if (modelle.length < 1 || modelle.length > MAX_MIX_MODELLE) {
    throw new AusgabeFehler('argument_ungueltig', `modelle: 1 to ${MAX_MIX_MODELLE} models are required`);
  }
  if (streifen && streifen.length !== modelle.length) throw new AusgabeFehler('argument_ungueltig', 'streifen: one entry per model is required');
  if (streifenA && streifenA.length !== modelle.length) throw new AusgabeFehler('argument_ungueltig', 'streifenA: one entry per model is required');
  return a.analyseLauf([{ art: 'master' }], true, false, async ({ jetzt, p, render }) => {
    const teile: MixTeil[] = [];
    const aus: (MixTeil | null)[] = streifen ? streifen.map(() => null) : [], ausA: (MixTeil | null)[] = streifenA ? streifenA.map(() => null) : [];
    // the strips of a model are rendered while that model's playback is loaded; the render files live in the temporary folder of analyseLauf
    for (const [i, m] of modelle.entries()) {
      const q = exportSicht(m);
      const w = zugang.schreibeWiedergabe(q);
      const frei = haltePlayback(zugang.arbeitsordner(), w.nr);   // the master and the strips read it one after another: edits made meanwhile must not sweep it
      try {
        const r = await render(`mix-${i}`, reglerAusProjekt(q), w.nr);
        teile.push(r.spitze_db <= STILLE_DB ? { stumm: true } : r);
        const st = streifen?.[i];
        if (st) aus[i] = await rendereEinStreifen(zugang, m, w.nr, st, `mix-${i}`, von, bis, render);
        if (i === 0 && streifenA) {
          for (const [k, sa] of streifenA.entries()) {
            if (sa) ausA[k] = await rendereEinStreifen(zugang, m, w.nr, sa, `mixa-${k}`, von, bis, render);
          }
        }
      } finally { frei(); fs.rmSync(w.datei, { force: true }); }
    }
    return nimm({ rev: p.rev, slug: jetzt.slug, teile, streifen: aus, streifenA: ausA });
  }, von, bis);
}
