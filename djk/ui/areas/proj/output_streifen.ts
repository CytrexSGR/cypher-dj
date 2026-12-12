// ANALYZE slice 1: the strip renders of an analysis run (Ausgabe.rendereStreifen), split out of output.ts to keep it under the size ceiling.
// The renders are independent processes and run up to `analyseGrenze()` at once; see the comment inside.
import fs from 'node:fs';
import type { Projekt, Spur } from '../../project/model.ts';
import { sucheSpur } from '../../project/model.ts';
import type { AnalyseQuelle } from '../../project/sound_contract.ts';
import { pfadVonGruppe, schluesselPlan, schluesselReturns, reglerAusProjekt } from '../../project/render.ts';
import { mitGrenze } from '../../project/pool.ts';
import { BEHALTE } from '../../project/playback.ts';
import { stempelKarte, type TempoEintrag } from '../../project/tempo_rechnung.ts';
import {
  belegteSpuren, fehl, gruppeStummImMix, hatLane, masterVorStufe, mitgliederVon, ohneFremdeLanen, reglerEinzeln, reglerGruppe,
  reglerReturn, returnGespeist, returnStummImMix, stummImMix, type Ausgabe,
} from './output.ts';

/** ANALYZE slice 1: renders the strips `quellen` (one render each, as lautheit() renders that kind) under the output lock `{art: 'analyse'}` and hands the
 *  WAVs to `nimm` while they exist. A strip the mix silences is a part with `stumm: true` and no render. Everything temporary is gone when this returns,
 *  whatever happens. Unlike lautheit() the transport may run when no track needs a freeze (the offline render does not touch the playing core). */
export async function rendereStreifen<T>(ag: Ausgabe, quellen: AnalyseQuelle[], von: number, bis: number, ohneFreeze: boolean,
  nimm: (r: { rev: number; slug: string; tempo_bpm: number; tempo_karte?: TempoEintrag[];
    /** The model the strips were rendered from (read only: copy what is needed before the first await). */
    projekt: Projekt;
    teile: ({ name: string; datei: string; spitze_db: number; frames: number } | { name: string; stumm: true })[] }) => Promise<T>,
  opt: { ohneMaster?: boolean; parallel?: boolean; signal?: AbortSignal; gesamt?: (n: number) => void; teilFertig?: (name: string) => void } = {}): Promise<T> {
  return ag.analyseLauf(quellen, ohneFreeze, true, async ({ jetzt, p, w, render: render0 }) => {
    const wnr = w!.nr;
    // B1: ohne_master takes the production master stages and its fader out of every render of this call
    const render: typeof render0 = (name, regler, ...rest) => render0(name, opt.ohneMaster ? { ...regler, ...masterVorStufe(p) } : regler, ...rest);
    const teile: ({ name: string; datei: string; spitze_db: number; frames: number } | { name: string; stumm: true })[] = new Array(quellen.length);
    // The renders are independent processes: up to `grenze` run at once (one when opt.parallel is off: the serial path), each job fills its place by
    // index so the answer keeps the order of `quellen` whatever finishes first. A playback file of a render that needs its own is kept until the
    // renders in flight have read theirs (BEHALTE would prune it otherwise).
    const grenze = opt.parallel ? ag.analyseGrenze() : 1;
    const halte = BEHALTE + grenze + 1;
    const schreibeEinzel = (s: Spur, behalte?: readonly Spur[]): { nr: number; datei: string } | null => {
      const q = ohneFremdeLanen(p, s, behalte ?? schluesselPlan(p, s).spuren);
      return q ? ag.zugang.schreibeWiedergabe(q, halte) : null;
    };
    const jobs: { i: number; master: boolean; lauf: () => Promise<void> }[] = [];
    const fertig = (i: number, t: (typeof teile)[number]): void => { teile[i] = t; opt.teilFertig?.(t.name); };
    for (const [i, x] of quellen.entries()) {
      if (x.art === 'spur') {
        const s = sucheSpur(p, x.id ?? '') ?? fehl('spur_unbekannt', `there is no track ${x.id}`);
        // as lautheit(): the base values decide only for a track without a fader/mute/solo lane; a track with nothing in the range is not rendered
        const belegt = belegteSpuren(p, von, bis, ag.zugang.maschinenLauf?.()).includes(s);
        if ((stummImMix(p, s) && !hatLane(s)) || !belegt) { fertig(i, { name: s.name, stumm: true }); continue; }
        jobs.push({ i, master: false, lauf: async () => {
          const einzel = schreibeEinzel(s);
          try { fertig(i, { name: s.name, ...await render(`spur-${s.nr}`, reglerEinzeln(s, p), einzel?.nr ?? wnr, schluesselPlan(p, s).ids) }); }
          finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        } });
      } else if (x.art === 'gruppe') {
        const g = (p.gruppen ?? []).find((y) => y.id === x.id) ?? fehl('gruppe_unbekannt', `there is no group ${x.id}`);
        const mit = mitgliederVon(p, g);
        if (gruppeStummImMix(p, g) || mit.every((m) => stummImMix(p, m) && !hatLane(m))) { fertig(i, { name: g.name, stumm: true }); continue; }
        const sl = schluesselPlan(p, pfadVonGruppe(p, g));
        jobs.push({ i, master: false, lauf: async () => {
          const einzel = schreibeEinzel(mit[0], [...mit.slice(1), ...sl.spuren]);
          try { fertig(i, { name: g.name, ...await render(`gruppe-${g.nr}`, reglerGruppe(g, p), einzel?.nr ?? wnr, sl.ids) }); }
          finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        } });
      } else if (x.art === 'return') {
        const r = (p.returns ?? []).find((y) => y.id === x.id) ?? fehl('return_unbekannt', `there is no return ${x.id}`);
        if (returnStummImMix(p, r) || !returnGespeist(p, r)) { fertig(i, { name: r.name, stumm: true }); continue; }
        jobs.push({ i, master: false, lauf: async () => {
          fertig(i, { name: r.name, ...await render(`return-${r.nr}`, reglerReturn(r, p), wnr, schluesselReturns(p, r).map((y) => `ret/${y.nr}`), true) });
        } });
      } else {
        jobs.push({ i, master: true, lauf: async () => { fertig(i, { name: 'Master', ...await render('master', reglerAusProjekt(p), wnr) }); } });
      }
    }
    opt.gesamt?.(quellen.length);
    // the master (the whole mix) is the longest render: it starts first, so it does not start last and stretch the run by its full length
    if (grenze > 1) jobs.sort((a, b) => Number(b.master) - Number(a.master));
    await mitGrenze(jobs.map((j) => j.lauf), grenze, () => ag.renderAbbruch?.abort());
    return nimm({ rev: p.rev, slug: jetzt.slug, tempo_bpm: p.tempo_bpm, ...stempelKarte(p), projekt: p, teile });
  }, von, bis, { signal: opt.signal, cpus: ag.analyseCpus() });
}
