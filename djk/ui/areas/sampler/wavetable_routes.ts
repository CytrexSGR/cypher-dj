// WAVETABLE: POST /sampler/wavetable makes a synth sound of a recording (sampler/wavetable.ts) from any source of the cut store, optionally a stretch of it
// in seconds, and optionally puts it on a new NOTE track of the open workbench module. Joined to the sampler routes by one line in area.ts.
import fs from 'node:fs';
import { KatalogFehler, type Zeile } from '../../catalog.ts';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { AUDIO_ENDUNG, dateiName, dekodiereDateiAsync, loeseAuf } from '../../sampler/file.ts';
import { ladeQuellAudio, loesePfadQuelle, SchnittFehler, type Ordner, type Quelle as SchnittQuelle } from '../../sampler/schnitt.ts';
import { legeWavetable, loescheWavetable, NAME_MAX } from '../../sampler/wavetable.ts';
import { alsAntwort, leseKoerper } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { SamplerOptionen } from './area.ts';
import { geraetAufSpur, offenFuerSpur } from './tone_routes.ts';

type Quelle = 'andreas' | 'cypher';
const SR = 48000;
const STUECK_MAX_S = 60, BIS_MAX_S = 600;
const NOTE_BEATS = 4;

const arg = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { text });
const sekunde = (v: unknown, was: string): number | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !(v >= 0 && v <= BIS_MAX_S)) throw arg(`${was}: seconds from 0 to ${BIS_MAX_S} expected`);
  return v;
};

/** The recording of a source: the whole of it (up to 60 s) or the stretch from `von` to `bis` seconds, as mono at 48 kHz. Files are decoded without the
 *  trimming of leading silence, so the seconds are the seconds of the file. */
async function aufnahme(q: SchnittQuelle, von: number | undefined, bis: number | undefined, o: Ordner): Promise<{ mono: Float32Array; name: string; ausschnitt?: [number, number] }> {
  let daten: Float32Array, name: string;
  if (q.art === 'datei' || q.art === 'pfad' || q.art === 'katalog') {
    const schraeg = q.ref.indexOf('/');
    const pfad = q.art === 'katalog' ? o.katalogPfad!(q.ref)! : q.art === 'pfad' ? loesePfadQuelle(q.ref, o) : loeseAuf(q.ref.slice(0, schraeg), q.ref.slice(schraeg + 1), o);
    if (!AUDIO_ENDUNG.test(pfad) && !/\.(mp3|m4a|aac|opus)$/i.test(pfad)) throw new SchnittFehler(422, 'format_falsch', `${dateiName(pfad)} is not an audio file`);
    daten = await dekodiereDateiAsync(pfad, bis ?? BIS_MAX_S);
    name = dateiName(pfad);
  } else ({ daten, name } = ladeQuellAudio(q, o));
  const frames = daten.length >> 1;
  const a = Math.round((von ?? 0) * SR), b = bis === undefined ? frames : Math.min(frames, Math.round(bis * SR));
  if (a >= b) throw arg(`von_s/bis_s: the source is ${(frames / SR).toFixed(2)} s long, the stretch from ${(a / SR).toFixed(2)} to ${(b / SR).toFixed(2)} s is empty`);
  if (b - a > STUECK_MAX_S * SR) throw new SchnittFehler(422, 'zu_lang', `the source is longer than ${STUECK_MAX_S} s: name a stretch with von_s and bis_s`);
  const mono = new Float32Array(b - a);
  for (let i = 0; i < mono.length; i++) mono[i] = (daten[(a + i) * 2] + daten[(a + i) * 2 + 1]) / 2;
  return { mono, name, ...(von !== undefined || bis !== undefined ? { ausschnitt: [a / SR, b / SR] as [number, number] } : {}) };
}

export function wavetableRouten(ctx: BereichKontext, opt: SamplerOptionen): Route[] {
  const ordner = (): Ordner => ({ ordner: opt.ordner, loops: opt.loops, module: opt.module });

  // The file of a catalog row (`ref` is its sha); a library track is welcome here (a stretch of it), a protected sample is not.
  const katalogDatei = (sha: string): string => {
    if (!opt.katalog) throw new SchnittFehler(503, 'katalog_fehlt', 'no catalog is available');
    let z: Zeile | null;
    try { z = opt.katalog.eintrag(sha); } catch (e) { if (e instanceof KatalogFehler) throw new SchnittFehler(e.code, e.fehler, e.fehler); throw e; }
    if (!z || z.pfad === null || !fs.existsSync(z.pfad)) throw new SchnittFehler(404, 'quelle_unbekannt', `catalog file ${sha.slice(0, 16)} is unknown or not on disk`);
    if (z.schutz !== null) throw new SchnittFehler(422, 'format_falsch', 'this sample is protected (an Ableton factory sample); only Live reads it');
    return z.pfad;
  };

  const neu = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    for (const k of Object.keys(d)) if (!['quelle', 'name', 'von_s', 'bis_s', 'spur'].includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
    const q = d.quelle as SchnittQuelle | undefined;
    if (typeof q !== 'object' || q === null || typeof q.art !== 'string' || typeof q.ref !== 'string') throw arg('quelle: {art, ref} expected');
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name.trim() === '' || d.name.trim().length > NAME_MAX)) throw arg(`name: a text of 1..${NAME_MAX} characters expected`);
    if (d.spur !== undefined && typeof d.spur !== 'boolean') throw arg('spur: true or false expected');
    const von = sekunde(d.von_s, 'von_s'), bis = sekunde(d.bis_s, 'bis_s');
    if (von !== undefined && bis !== undefined && bis <= von) throw arg('bis_s: has to lie behind von_s');
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    if (d.spur === true) offenFuerSpur(opt);                             // before anything is made
    const datei = q.art === 'katalog' ? katalogDatei(q.ref) : '';
    const s = await aufnahme(q, von, bis, { ...ordner(), quellOrdner: opt.ordner, katalogPfad: () => datei });
    const e = legeWavetable({ mono: s.mono, name: (d.name as string | undefined) ?? s.name, quelle: { art: q.art, ref: q.ref }, ausschnitt: s.ausschnitt }, ordner());
    const kern = { graph: e.id, id: e.id, name: e.name, frames: e.frames, hz: e.hz, note: e.note,
      text: `Wavetable ${e.name}: ${e.frames} frames, around ${e.hz} Hz` };
    if (d.spur !== true) return { code: 200, j: kern };
    const weg = (): void => { try { loescheWavetable(e.id, ordner()); } catch { /* the refusal of the project is the error to report */ } };
    try {
      // the test note: the pitch of the recording, moved by octaves into C2..C5
      let ton = e.note;
      while (ton < 36) ton += 12;
      while (ton > 72) ton -= 12;
      const a = await geraetAufSpur(opt, { graph: e.id, name: e.name, ton, label: `Wavetable ${e.name}`, laengeBeats: () => NOTE_BEATS }, quelle);
      if (a.code !== 200) { weg(); return a; }
      return { code: 200, j: { ...kern, ...(a.j as Record<string, unknown>) } };
    } catch (x) { weg(); throw x; }
  };

  return [{
    methode: 'POST', pfad: '/sampler/wavetable', schutz: 'fremdePost', handler: async (q, r) => {
      const quelle = ctx.quelle();                                       // read at the start of the request
      let x: Antwort;
      try { x = await neu(await leseKoerper(q), quelle); }
      catch (e) { x = e instanceof SchnittFehler ? { code: e.code, j: { fehler: e.grund, text: e.text } } : alsAntwort(e, ctx); }
      json(r, x.code, x.j);
    },
  }];
}
