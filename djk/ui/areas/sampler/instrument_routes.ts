// Sample player stage 2, strand S: the routes /sampler/instrument*, /sampler/instrumente. A folder of multisamples is built into an instrument (sampler/instrument.ts),
// listed, put on a new instrument track (one history step) and deleted while nothing plays it. Joined to the sampler routes in area.ts.
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { aendereBlenden, baueInstrument, dateienVon, graphStimmen, pruefeBlenden, instrumentLauf, instrumentName, instrumentText, liesInstrument, listeInstrumente, loescheInstrument, mitteVon, zeileVon, type Instrument } from '../../sampler/instrument.ts';
import { neuerSpitzenSpeicher, zonenKarte, zonenSpitzen } from '../../sampler/instrument_map.ts';
import { exportiereSfz, importiereSfz } from '../../sampler/sfz_instrument.ts';
import { SchnittFehler, type Ordner } from '../../sampler/schnitt.ts';
import { alsAntwort, leseKoerper } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { nutzer, type SamplerOptionen } from './area.ts';
import { fundstellen, geraetAufSpur, inGebrauch, offenFuerSpur } from './tone_routes.ts';

type Quelle = 'andreas' | 'cypher';
const SPUR_BEATS = 2;   // length of the one note of an instrument track, in beats

/** The stage 2c fields of a build or change request (sampler node in zone mode): key cross-fade 0..24 keys, velocity cross-fade 0..127, release hold 0..60 s; 0 is off. */
const BLENDEN_FELDER = ['taste_blende', 'vel_blende', 'frei_halte'] as const;
const arg = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { text });
const nurSchluessel = (d: Record<string, unknown>, ...erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
};

/** The instrument part every route shares: `instrument` (the row of the list plus the graph name) and its one-line `text`. */
export const instrumentKern = (i: Instrument, varianten: string[] = []): Record<string, unknown> => ({
  instrument: { ...zeileVon(i), graph: instrumentName(i.id), ...(varianten.length > 0 ? { varianten } : {}) }, text: instrumentText(i),
});

export function instrumentRouten(ctx: BereichKontext, opt: SamplerOptionen): Route[] {
  const ordner = (): Ordner => ({ ordner: opt.ordner, loops: opt.loops, module: opt.module });
  const gesperrt = (quelle: Quelle): void => { if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt'); };
  const idArg = (v: unknown): string => {
    if (typeof v !== 'string' || v === '') throw arg('id: the id of an instrument expected');
    return v;
  };
  const gefunden = (id: string): Instrument => {
    const i = liesInstrument(id, ordner());
    if (!i) throw new SchnittFehler(404, 'instrument_unbekannt', `instrument ${id} does not exist`);
    return i;
  };
  const spitzenSpeicher = neuerSpitzenSpeicher(64);
  /** `GET /sampler/instrument/spitzen`: bounded peaks of one zone, cached per `id/zone/punkte` (packs never change, ids are random). */
  const spitzen = async (url: URL): Promise<Antwort> => {
    const ganz = (name: string, lo: number, hi: number, vorgabe?: number): number => {
      const t = url.searchParams.get(name);
      if (t === null && vorgabe !== undefined) return vorgabe;
      if (t === null || !/^\d+$/.test(t) || Number(t) < lo || Number(t) > hi) throw arg(`${name}: a whole number from ${lo} to ${hi} expected`);
      return Number(t);
    };
    const i = gefunden(idArg(url.searchParams.get('id')));
    const zone = ganz('zone', 0, i.zonen.length - 1);
    const punkte = ganz('punkte', 16, 2000, 800);
    const schluessel = `${i.id}/${zone}/${punkte}`;
    const z = i.zonen[zone];
    let j = spitzenSpeicher.hole(schluessel) as Record<string, unknown> | undefined;
    if (j === undefined) {
      const s = await zonenSpitzen(dateienVon(i.id, ordner()).pack, z, punkte, i.id);
      j = { id: i.id, zone, ...s, ...(z.loop !== undefined ? { loop: [z.loop[0] - z.a, z.loop[1] - z.a] } : {}) };
      spitzenSpeicher.lege(schluessel, j);
    }
    return { code: 200, j };
  };
  /** Puts the stored instrument on a new track; the answer is the instrument part plus `rev`, `projekt`, `spur_id`. A refusal or failure leaves the store as it was when `neu`. */
  const aufSpur = async (i: Instrument, quelle: Quelle, varianten: string[], neu: boolean): Promise<Antwort> => {
    const weg = (): void => { if (neu) { try { loescheInstrument(i.id, ordner()); } catch { /* the refusal of the project is the error to report */ } } };
    try {
      const a = await geraetAufSpur(opt, { graph: instrumentName(i.id), name: i.name, ton: mitteVon(i), label: `Instrument ${i.name}`, laengeBeats: () => SPUR_BEATS }, quelle);
      if (a.code !== 200) { weg(); return a; }
      return { code: 200, j: { ...instrumentKern(i, varianten), ...(a.j as Record<string, unknown>) } };
    } catch (e) { weg(); throw e; }
  };

  const neu = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'wurzel', 'ordner', 'name', 'spur', 'release', ...BLENDEN_FELDER);
    if (typeof d.wurzel !== 'string' || d.wurzel === '') throw arg('wurzel: the name of a sample root expected');
    if (d.ordner !== undefined && typeof d.ordner !== 'string') throw arg('ordner: a path inside the root expected');
    if (d.spur !== undefined && typeof d.spur !== 'boolean') throw arg('spur: true or false expected');
    if (d.release !== undefined && typeof d.release !== 'boolean') throw arg('release: true or false expected');
    const blenden = pruefeBlenden(d);
    gesperrt(quelle);
    if (d.spur === true) offenFuerSpur(opt);                             // before anything is made
    const g = await baueInstrument({ wurzel: d.wurzel, ordner: (d.ordner as string | undefined) ?? '', name: d.name as string | undefined, release: d.release as boolean | undefined, blenden }, ordner());
    if (d.spur !== true) return { code: 200, j: instrumentKern(g.instrument, g.varianten) };
    return aufSpur(g.instrument, quelle, g.varianten, true);
  };

  /** An .sfz inside a sample root becomes an instrument; the answer carries what was ignored, left out and approximated (see sampler/sfz_instrument.ts). */
  const sfzNeu = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'wurzel', 'datei', 'name', 'spur', ...BLENDEN_FELDER);
    if (typeof d.wurzel !== 'string' || d.wurzel === '') throw arg('wurzel: the name of a sample root expected');
    if (typeof d.datei !== 'string' || d.datei === '') throw arg('datei: the path of an .sfz file inside the root expected');
    if (d.spur !== undefined && typeof d.spur !== 'boolean') throw arg('spur: true or false expected');
    const blenden = pruefeBlenden(d);
    gesperrt(quelle);
    if (d.spur === true) offenFuerSpur(opt);                             // before anything is made
    const g = await importiereSfz({ wurzel: d.wurzel, datei: d.datei, name: d.name as string | undefined, blenden }, ordner());
    const extra = { ignoriert: g.ignoriert, uebersprungen: g.uebersprungen, hinweise: g.hinweise };
    if (d.spur !== true) return { code: 200, j: { ...instrumentKern(g.instrument), ...extra } };
    const a = await aufSpur(g.instrument, quelle, [], true);
    return a.code === 200 ? { code: 200, j: { ...(a.j as Record<string, unknown>), ...extra } } : a;
  };

  /** Writes an instrument as an .sfz with WAV samples into a folder of a sample root; an existing target is never overwritten. */
  const sfzAus = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'id', 'wurzel', 'ordner');
    const id = idArg(d.id);
    if (typeof d.wurzel !== 'string' || d.wurzel === '') throw arg('wurzel: the name of a sample root expected');
    if (d.ordner !== undefined && typeof d.ordner !== 'string') throw arg('ordner: a path inside the root expected');
    gesperrt(quelle);
    return { code: 200, j: await exportiereSfz({ id, wurzel: d.wurzel, ordner: d.ordner as string | undefined }, ordner()) };
  };

  /** Sets the stage 2c values of a stored instrument and writes its graph again. A track of the open project that plays the instrument takes the values at once:
   *  the playback is loaded again (no history step), as for a tone root. While a freeze, export or recording holds the load lock the load is only remembered
   *  (`neu_laden_aufgeschoben`); a failing load is reported in `neu_laden_fehler`, the values stay stored. */
  const blenden = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'id', ...BLENDEN_FELDER);
    const id = idArg(d.id);
    if (!BLENDEN_FELDER.some((k) => d[k] !== undefined)) throw arg('taste_blende, vel_blende or frei_halte expected');
    pruefeBlenden(d);
    gefunden(id);
    gesperrt(quelle);
    const i = aendereBlenden(id, d, ordner());
    const o = opt.zugang.offen();
    const spielt = o !== null && o !== undefined && nutzer(o.projekt, instrumentName(id)).length > 0;
    let neuGeladen = false, aufgeschoben = false, fehler: string | undefined;
    if (spielt) {
      try { neuGeladen = await opt.sitzung.ladeLiveNeuFrei(); aufgeschoben = !neuGeladen; } catch (e) { fehler = `the playback could not be reloaded: ${(e as Error).message}`; }
    }
    return { code: 200, j: { ...instrumentKern(i), neu_geladen: neuGeladen, ...(aufgeschoben ? { neu_laden_aufgeschoben: true } : {}), ...(fehler !== undefined ? { neu_laden_fehler: fehler } : {}) } };
  };

  const spur = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'id');
    const i = gefunden(idArg(d.id));
    gesperrt(quelle);
    offenFuerSpur(opt);
    return aufSpur(i, quelle, [], false);
  };

  const loeschen = (d: Record<string, unknown>, quelle: Quelle): Antwort => {
    nurSchluessel(d, 'id');
    const i = gefunden(idArg(d.id));
    gesperrt(quelle);
    const { imOffenen, stellen } = fundstellen(opt, instrumentName(i.id));
    if (stellen.length > 0) throw inGebrauch('the instrument is', stellen, imOffenen, 'instrument_in_gebrauch');
    loescheInstrument(i.id, ordner());
    return { code: 200, j: { ok: true } };
  };

  const antworte = async (r: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
    let x: Antwort;
    try { x = await f(); } catch (e) { x = e instanceof SchnittFehler ? { code: e.code, j: { fehler: e.grund, text: e.text } } : alsAntwort(e, ctx); }
    json(r, x.code, x.j);
  };
  const post = (pfad: string, f: (d: Record<string, unknown>, q: Quelle) => Antwort | Promise<Antwort>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, r) => {
      const quelle = ctx.quelle();                                       // read at the start of the request
      await antworte(r, async () => f(await leseKoerper(q), quelle));
    },
  });
  return [
    post('/sampler/instrument', neu),
    { methode: 'GET', pfad: '/sampler/instrument/lauf', schutz: 'offen', handler: async (_q, r) => antworte(r, () => ({ code: 200, j: instrumentLauf() })) },
    { methode: 'GET', pfad: '/sampler/instrumente', schutz: 'offen', handler: async (_q, r) => antworte(r, () => ({ code: 200, j: { instrumente: listeInstrumente(ordner()).map((i) => { const stimmen = graphStimmen(i.id, ordner()); return { ...zeileVon(i), ...(stimmen !== undefined ? { stimmen } : {}) }; }) } })) },
    { methode: 'GET', pfad: '/sampler/instrument/zonen', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => ({ code: 200, j: zonenKarte(gefunden(idArg(url.searchParams.get('id')))) })) },
    { methode: 'GET', pfad: '/sampler/instrument/spitzen', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => spitzen(url)) },
    post('/sampler/instrument/sfz', sfzNeu),
    post('/sampler/instrument/sfz/export', sfzAus),
    post('/sampler/instrument/blenden', blenden),
    post('/sampler/instrument/spur', spur),
    post('/sampler/instrument/loeschen', loeschen),
  ];
}
