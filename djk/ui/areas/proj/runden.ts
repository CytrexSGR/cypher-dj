// The two rounds of the open project (FIND SOUND and FIND MIX) and their routes. One round per server: each round ends the other when it starts
// (`andereEnde`). Built here so that output.ts only calls baueRunden.
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import type { Projekt } from '../../project/model.ts';
import type { Messung } from '../../project/sound_runde_contract.ts';
import { bildVon, merkmale } from '../../project/sound_runde.ts';
import { AusgabeFehler, STILLE_DB, alsAntwort, leseKoerper, type Ausgabe } from './output.ts';
import { rendereMixVarianten, type MixTeil } from './output_mix.ts';
import { messeLautheit } from '../../project/loudness.ts';
import { SCHWELLEN } from '../../project/sound_contract.ts';
import type { ProjZugang } from './area.ts';
import { analysiereImWerk } from './sound_analysis.ts';
import { KlangRunde, LEERLAUF_MS } from './sound_runde.ts';
import { bauwegListe } from '../../project/bauweg.ts';
import { KR_NAME, loescheRundenGraphen } from '../../project/sound_graphs.ts';
import { graphenOrdner } from '../../graphs.ts';
import { pruefeBkSchreiben } from '../../sampler/bk_schutz.ts';
import { TaktUhr, baueTaktZugang } from './sound_bar.ts';
import { MixRunde } from './mix_runde.ts';
import fs from 'node:fs';
import path from 'node:path';
import { erlaubteWurzeln } from '../../importe.ts';
import { innerhalb } from '../../sampler/kit_ordner.ts';
import { NOTEN_ARTEN, GrooveFehler, aktiveNotenZahl, grooveVonDatei, notenVarianten, type GrooveRef, type NotenArt } from '../../project/notes_variants.ts';

type Handler = (q: http.IncomingMessage, r: http.ServerResponse) => Promise<void>;
const antworte = (f: (d: Record<string, unknown>) => Promise<unknown>): Handler => async (q, r) => {
  try { json(r, 200, await f(await leseKoerper(q))); } catch (e) { const x = alsAntwort(e); json(r, x.code, x.body); }
};
const lage = (f: () => unknown): Handler => async (_q, r) => {
  try { json(r, 200, f()); } catch (e) { const x = alsAntwort(e); json(r, x.code, x.body); }
};

type Hinweiswerte = { true_peak_db: number | null; korrelation_tief: number | null };
// one rendered WAV reduced to features and the third-octave picture, plus the hint values of a master: the true peak (loudness measurement) and the
// correlation of the lowest stereo band (`stereo.baender[0]`). A value that cannot be measured (a band without level, a failing loudness run) is null: its
// hint is left out. A silent part (or none) is null.
async function messeTeil(t: MixTeil): Promise<{ messung: Messung; hinweis: Hinweiswerte } | null> {
  if ('stumm' in t || t.spitze_db <= STILLE_DB) return null;
  try {
    const [x, l] = await Promise.all([analysiereImWerk({ quelle: t.datei, frames: [t.frames] }).then((w) => w.quelle),
      messeLautheit(t.datei, ['ffmpeg'], 120_000).catch(() => null)]);
    const tief = x.stereo.baender[0];
    return { messung: { m: merkmale(x), bild: bildVon(x) },
      hinweis: { true_peak_db: l && !l.loudness_fehler ? l.true_peak_dbtp : null,
        korrelation_tief: tief && tief.pegel_db > SCHWELLEN.pegelMinDb ? tief.korrelation : null } };
  } catch (e) {
    if (e instanceof AusgabeFehler) throw e;
    throw new AusgabeFehler('render_fehler', 'the analysis failed', (e as Error)?.message ?? String(e));
  }
}

// POST /proj/mix/noten_vorschlag {spur_id, arten?, groove?} -> {kandidaten: [{art, text, befehle}]}
function notenVorschlag(zugang: ProjZugang, d: Record<string, unknown>): { kandidaten: ReturnType<typeof notenVarianten> } {
  for (const k of Object.keys(d)) if (k !== 'spur_id' && k !== 'arten' && k !== 'groove') throw new AusgabeFehler('argument_ungueltig', `unknown field ${k}`);
  if (typeof d.spur_id !== 'string' || d.spur_id === '') throw new AusgabeFehler('argument_ungueltig', 'spur_id: a track id is required');
  let arten: NotenArt[] | undefined;
  if (d.arten !== undefined) {
    if (!Array.isArray(d.arten) || d.arten.length === 0 || d.arten.some((x) => !(NOTEN_ARTEN as readonly unknown[]).includes(x))) {
      throw new AusgabeFehler('argument_ungueltig', `arten: a non-empty list of ${NOTEN_ARTEN.join(', ')}`);
    }
    arten = d.arten as NotenArt[];
  }
  let groove: GrooveRef | undefined;
  if (d.groove !== undefined) {
    if (typeof d.groove !== 'string') throw new AusgabeFehler('argument_ungueltig', 'groove: the path of a groove result file');
    try {
      const real = innerhalb(d.groove, erlaubteWurzeln());
      groove = grooveVonDatei(JSON.parse(fs.readFileSync(real, 'utf8')), path.basename(real).replace(/\.json$/i, ''));
    } catch (e) {
      if (e instanceof GrooveFehler) throw new AusgabeFehler('argument_ungueltig', 'groove: the file is no groove result', e.message);
      throw new AusgabeFehler('argument_ungueltig', 'groove: the file is not inside the allowed folders or is not readable JSON');
    }
  }
  const o = zugang.offen() ?? new AusgabeFehler('kein_projekt', 'no project is open');
  if (o instanceof AusgabeFehler) throw o;
  const spur = o.projekt.spuren.find((s) => s.id === d.spur_id);
  if (spur === undefined) throw new AusgabeFehler('spur_unbekannt', `no track ${d.spur_id}`);
  if (aktiveNotenZahl(o.projekt, spur) === 0) throw new AusgabeFehler('keine_noten', `track ${spur.id} has no MIDI notes in the loop range`);
  return { kandidaten: notenVarianten(o.projekt, spur, { ...(arten === undefined ? {} : { arten }), ...(groove === undefined ? {} : { groove }) }) };
}

/** Round graphs a crashed server left behind: every `kr-<12 hex>.json` in the graph folder older than `alterMs` (twice the idle time of a round).
 *  A round renews its files' modification time with every request, so the files of a round that is still running are younger. Never throws (a
 *  test instance that points at the owner's folder is refused by the guard and logged); answers the names it removed. */
export function raeumeRundenGraphen(
  log: (z: string) => void, ordner: string = graphenOrdner(), alterMs = 2 * LEERLAUF_MS, jetzt = Date.now(),
): string[] {
  const weg: string[] = [];
  try {
    for (const d of fs.readdirSync(ordner)) {
      const name = d.replace(/\.json$/, '');
      if (!d.endsWith('.json') || !KR_NAME.test(name)) continue;
      const datei = path.join(ordner, d);
      if (jetzt - fs.statSync(datei).mtimeMs <= alterMs) continue;
      pruefeBkSchreiben(datei);
      weg.push(name);
    }
    loescheRundenGraphen(weg, ordner);
  } catch (e) { log(`find sound: sweep of round graphs failed: ${e instanceof Error ? e.message : String(e)}`); return []; }
  return weg;
}

export function baueRunden(ctx: BereichKontext, a: Ausgabe, zugang: ProjZugang, uhr: TaktUhr): { klang: KlangRunde; mix: MixRunde; routen: Route[] } {
  const pruefeSchreiben = (): void => {
    if (ctx.quelle() === 'cypher' && ctx.kiGestoppt()) throw new AusgabeFehler('ki_gestoppt', 'Stop Cypher is set');
  };
  raeumeRundenGraphen((z) => ctx.log({ typ: 'klang_raeumen', text: z }));
  const takt = baueTaktZugang(ctx, uhr, () => zugang.offen());
  const klang: KlangRunde = new KlangRunde({ ausgabe: a, zugang, quelle: () => ctx.quelle(), log: (z) => ctx.log(z), takt,
    kiGestoppt: () => ctx.kiGestoppt(), pruefeSchreiben, andereEnde: () => mix.ende() });
  const mix: MixRunde = new MixRunde({
    render: (modelle: readonly Projekt[], von, bis, streifen, streifenA) => rendereMixVarianten(a, zugang, modelle, von, bis, async (x) => {
      const master = await Promise.all(x.teile.map(messeTeil));
      return {
      rev: x.rev, slug: x.slug, master: master.map((y) => y?.messung ?? null), hinweisWerte: master.map((y) => y?.hinweis ?? null),
      streifen: (await Promise.all(x.streifen.map((t) => (t ? messeTeil(t) : null)))).map((y) => y?.messung ?? null),
      streifenA: (await Promise.all(x.streifenA.map((t) => (t ? messeTeil(t) : null)))).map((y) => y?.messung ?? null) };
    }, streifen, streifenA),
    zugang, quelle: () => ctx.quelle(), log: (z) => ctx.log(z), takt, kiGestoppt: () => ctx.kiGestoppt(), pruefeSchreiben,
    andereEnde: () => klang.ende(), verteile: (e) => ctx.verteile({ a: String(e.a), f: e.f }) });
  const routen: Route[] = [
    { methode: 'POST', pfad: '/proj/klang/runde', schutz: 'fremdePost', handler: antworte(async (d) => klang.starte(d)) },
    { methode: 'GET', pfad: '/proj/klang/runde', schutz: 'offen', handler: lage(() => klang.lage()) },
    { methode: 'GET', pfad: '/proj/klang/bauwege', schutz: 'offen', handler: lage(() => ({ bauwege: bauwegListe() })) },
    { methode: 'POST', pfad: '/proj/klang/hoeren', schutz: 'fremdePost', handler: antworte((d) => klang.hoere(d)) },
    { methode: 'POST', pfad: '/proj/klang/waehlen', schutz: 'fremdePost', handler: antworte(async (d) => klang.waehle(d)) },
    { methode: 'POST', pfad: '/proj/klang/zurueck', schutz: 'fremdePost', handler: antworte(async (d) => klang.zurueck(d)) },
    { methode: 'POST', pfad: '/proj/klang/ende', schutz: 'fremdePost', handler: antworte(() => klang.ende()) },
    { methode: 'POST', pfad: '/proj/mix/runde', schutz: 'fremdePost',
      nurAgent: 'Absicht: a mix round is started by the agent; the page listens and judges (/proj/mix/hoeren)', handler: antworte(async (d) => mix.starte(d)) },
    { methode: 'GET', pfad: '/proj/mix/runde', schutz: 'offen', handler: lage(() => mix.lage()) },
    { methode: 'POST', pfad: '/proj/mix/hoeren', schutz: 'fremdePost', handler: antworte((d) => mix.hoere(d)) },
    { methode: 'POST', pfad: '/proj/mix/waehlen', schutz: 'fremdePost', handler: antworte((d) => mix.waehle(d)) },
    { methode: 'POST', pfad: '/proj/mix/ende', schutz: 'fremdePost', handler: antworte(() => mix.ende()) },
    // note proposals for one instrument track: candidates for a mix round (the project is not read for writing and not changed)
    { methode: 'POST', pfad: '/proj/mix/noten_vorschlag', schutz: 'fremdePost', handler: antworte(async (d) => notenVorschlag(zugang, d)) },
  ];
  return { klang, mix, routen };
}
