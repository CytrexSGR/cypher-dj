// The rack routes of the page server (drum rack, plan 2026-12-16 W1-C). Types and the route table come from the contract (contract.ts).
//   GET  /rack/zustand?strom=1     the grid of the stream's kit: pads, parameters, unknown names, undo depth     open
//   POST /rack/kit_waehlen         {strom?, kit}: the kit the stream plays (kit_ziel for the generator, start.env for the next start, the project)
//   POST /rack/pad_setzen          {strom?, note, sha | pfad, name?}: a library sound or a file onto a note
//   POST /rack/pad_einstellen      {strom?, note, halbton?, start_ms?, cutoff?, ...}: the parameters of kit.json schema 2 and 3 (null removes a key)
//   POST /rack/rueckgaengig        {strom?}: one step of the undo stack of the kit
//   POST /rack/auswahl             {strom?, note, treffer?, leer?}: the selected pad, which the learned pad knobs act on, or an empty cell (they write nothing then);
//                                  a controller hit keeps the pad of a turning knob (learn.ts)
//   GET  /rack/messung?strom&note&sha=a,b&tonart   measured descriptors of a pad as played and of up to 24 library sounds (areas/rack/measure.ts, W4-C)  open
//   POST /rack/anspielen           {strom?, note, vel?}: one hit of the pad through the core (`/erz/pad`), so the preview sounds like the pattern (W2-E)
//   POST /rack/pad_aus_schnitt     {strom?, kit?, note, id, scheiben, banken?}: slices of a stored workbench cut onto consecutive pads (W4-B)
//   POST /rack/resample            {strom?, note, quelle?, takte?, name?, trim?}: the master or a place strip for 1, 2 or 4 bars onto a pad (W4-B, areas/rack/resample.ts)
// A kit is edited in place; a version a saved project names is frozen first (project/kit_rendition.ts). Errors answer { ok: false, grund, text, fehler }
// (http/error_form.ts).
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';
import { erlaubteWurzeln } from '../../importe.ts';
import { KitFehler, type VerwaltungsOpt } from '../../project/kit_storage.ts';
import { fassungVon, zugriffVon, type ProjektZugriff } from '../../project/kit_rendition.ts';
import { stelleKlangEin } from '../../project/kit_sound.ts';
import { letzterSchritt, macheRueckgaengig, VERLAUF_MAX, zaehleSchritte } from '../../project/kit_history.ts';
import { inReihe } from '../../project/kit_reihe.ts';
import { schema3Feld, SCHEMA3_SCHLUESSEL } from '../../project/kit_schema3.ts';
import { KIT_NAME } from '../../project/model.ts';
import { KLANG_MAX_FRAMES, type KitOrdner } from '../../sampler/kit.ts';
import { dekodiereDateiAsync } from '../../sampler/file.ts';
import { innerhalb, type AusOrdnerOpt } from '../../sampler/kit_ordner.ts';
import { baueZustand, paramsVon } from './state.ts';
import { standardTreffer } from '../live/rack_recording.ts';
import { RackLernen } from './learn.ts';
import { setzePad } from './pad_setzen.ts';
import { resampleKern, type AufnahmeHaken } from './resample.ts';
import { padAusSchnittKern } from './pad_schnitt.ts';
import type { PadAuftrag, PadErgebnis } from './pad_audio.ts';
import { liesZiel, schreibeStartKit, schreibeZiel } from './target.ts';
import { liesRohKit, loeseNote, teileDes } from './part.ts';
import { zusatzKit } from '../../paths.ts';
import { baueMessung, MESS_KANDIDAT_SEKUNDEN, MESS_SHAS_MAX, type MessAntwort } from './measure.ts';
import { tonikaVon } from '../../project/kit_voices.ts';
import { STUDIO_STREAMS } from '../../public/pult_derived.js';
import {
  RACK_ROUTEN, type AnspielenAntwort, type AuswahlAntwort, type KitWaehlenAntwort, type PadEinstellenAntwort, type PadSetzenAntwort, type RackGrund, type RackStrom, type RackZustand, type RueckgaengigAntwort,
} from './contract.ts';

export interface RackOptionen {
  kitsOrdner: string;                                   // the global kit folder: the streams read this one
  musterOrdner: (strom: RackStrom) => string;           // the stream folder of the generator (kit_ziel, lebt.json, status.json)
  startEnv?: () => string | null;                       // start.env of the run folder, null without one (not started by djk-start)
  projekteWurzel?: () => string | null;                 // the project folder root (the freeze finds the projects that name a kit)
  zugriff?: () => ProjektZugriff | undefined;           // how the freeze and the stream record reach the projects (default: the project files)
  quellPfad?: (sha: string, hinweis: string) => string | null;   // the file of a library entry by sha
  ausOrdner?: Pick<AusOrdnerOpt, 'erlaubt' | 'dekodiere'>;       // test hooks: the roots a path may lie in, and the decoder
  tonart?: () => number | null;                         // the key of the open project as pitch class 0..11 (`tonart=projekt` of the measurement route)
  stroeme?: readonly RackStrom[];                       // the streams the rack serves (default 1..3, the streams that start with a kit)
  schnittOrdner?: () => KitOrdner;                      // where the stored cuts of the workbench lie (POST /rack/pad_aus_schnitt; default: the folders of the sampler)
  aufnahme?: AufnahmeHaken;                             // the loop recorder of the studio (POST /rack/resample); without it that route answers 503
  klick?: (strom: RackStrom, note: number, vel: number) => void;   // a pad played by the player on the page (POST /rack/anspielen, source andreas): the play-in recorder takes it
}

const START_FLAG: Record<number, string> = { 1: '--strudel-kit', 2: '--strudel-kit2', 3: '--strudel-kit3' };
const SCHEMA2_ANFRAGE = ['halbton', 'start_ms', 'ende_ms', 'attack_ms', 'release_ms', 'halten', 'choke', 'tasten'] as const;
// the ranges of the schema 2 keys (kit_storage.ts pruefeKlangParameter) and, from the table of kit_schema3.ts, of the schema 3 keys; a number outside is `ausserhalb_bereich`
const BEREICH: Record<string, [number, number]> = { halbton: [-48, 48], start_ms: [0, 60000], ende_ms: [0, 60000], attack_ms: [0, 2000], release_ms: [0, 10000], choke: [0, 255] };

class RackFehler extends KitFehler {
  constructor(code: number, grund: RackGrund | string, text?: string) { super(code, grund, text); }
}
const arg = (text: string): RackFehler => new RackFehler(400, 'argument_ungueltig', text);

/** The rack Bereich and the learn side of its knobs (areas/lernziele hands the /e/seitenziel of `strom/<n>/rack/<key>` to `lernen`). */
export interface RackBereich extends Bereich {
  lernen: RackLernen;
  legePads: (a: PadAuftrag) => Promise<PadErgebnis[]>;
  kits: () => Record<string, string>;                               // the kit of each kit stream now (`"1": "techno+rec"`); a stream without a kit is not in it
  waehleKit: (strom: number, kit: string) => Promise<KitWaehlenAntwort>;   // POST /rack/kit_waehlen without its http answer
}

export function rackBereich(ctx: Pick<BereichKontext, 'log' | 'quelle' | 'kiGestoppt' | 'sende' | 'verteile'>, opt: RackOptionen): RackBereich {
  const stroeme = opt.stroeme ?? [...STUDIO_STREAMS];
  const zugriff = (): ProjektZugriff | null => opt.zugriff?.() ?? (opt.projekteWurzel?.() ? zugriffVon({ projekteWurzel: opt.projekteWurzel() as string }) : null);
  const vopt = (): VerwaltungsOpt => {
    const z = zugriff(), w = opt.projekteWurzel?.();
    return { kitsOrdner: opt.kitsOrdner, quelle: 'global', ...(w ? { projekteWurzel: w } : {}), ...(z ? { zugriff: z } : {}) };
  };
  const stromVon = (v: unknown): RackStrom => {
    const s = v === undefined || v === null || v === '' ? 1 : typeof v === 'string' ? Number(v) : v;
    if (typeof s !== 'number' || !Number.isInteger(s) || !stroeme.includes(s)) throw arg(`strom: one of ${stroeme.join(', ')} expected`);
    return s;
  };
  const noteVon = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 255) throw new RackFehler(400, 'ausserhalb_bereich', 'note: a whole number from 0 to 255 expected');
    return v;
  };
  const ziel = (strom: RackStrom): string => {
    const z = liesZiel(opt.musterOrdner(strom));
    if (z === null) throw new RackFehler(404, 'kit_unbekannt', `stream ${strom} has no kit target (its generator is not running and no kit was chosen)`);
    return z;
  };
  const nichtGestoppt = (): void => { if (ctx.quelle() === 'cypher' && ctx.kiGestoppt()) throw new RackFehler(409, 'ki_gestoppt', grundText('ki_gestoppt')); };
  const koerperLesen = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => { try { return await koerper(q); } catch { throw new RackFehler(400, 'json'); } };

  const antworte = (q: http.IncomingMessage, a: http.ServerResponse, f: () => unknown | Promise<unknown>): Promise<void> =>
    Promise.resolve().then(f).then((x) => json(a, 200, x), (e: unknown) => {
      if (e instanceof KitFehler) { ctx.log({ typ: 'rack_abgelehnt', grund: e.grund }); return json(a, e.code, fehlerKoerper(e.grund, e.text)); }
      ctx.log({ typ: 'rack_fehler', fehler: (e as Error)?.message ?? String(e) });
      q.resume();
      return json(a, 500, fehlerKoerper('kit_fehler', grundText('kit_fehler')));
    });

  const zustand = (url: URL): RackZustand | { ok: false; strom: RackStrom; grund: string; fehler: string; text: string } => {
    const strom = stromVon(url.searchParams.get('strom'));
    // a stream without a kit is a normal state for the page (`leer=ok`): said in the body, not as a 404 that fills the browser console on every poll
    if (url.searchParams.get('leer') === 'ok' && liesZiel(opt.musterOrdner(strom)) === null) {
      return { ok: false, strom, grund: 'kit_unbekannt', fehler: 'kit_unbekannt', text: `stream ${strom} has no kit target (its generator is not running and no kit was chosen)` };
    }
    return{ ...baueZustand({ wurzel: opt.kitsOrdner, muster: opt.musterOrdner(strom), ziel: ziel(strom), strom, zugriff: zugriff() }), auswahl: lernen.auswahl(strom) };
  };

  // the measurement of the hand tool `rack`: a pad as played, library sounds by sha, the tuning to a key (areas/rack/measure.ts)
  const messung = async (url: URL): Promise<MessAntwort> => {
    const strom = stromVon(url.searchParams.get('strom'));
    const noteText = url.searchParams.get('note'), shaText = url.searchParams.get('sha'), tonartText = url.searchParams.get('tonart');
    const shas = shaText === null || shaText === '' ? [] : shaText.split(',');
    if (noteText === null && shas.length === 0) throw arg('give note and/or sha');
    if (shas.length > MESS_SHAS_MAX) throw arg(`sha: at most ${MESS_SHAS_MAX} per request`);
    if (shas.some((s) => !/^[0-9a-zA-Z]{1,64}$/.test(s))) throw arg('sha: a list of library hashes expected');
    let note: number | undefined;
    if (noteText !== null) { note = /^\d{1,3}$/.test(noteText) ? Number(noteText) : NaN; noteVon(note); }
    let tonika: { wert: number | null } | null = null;
    if (tonartText !== null) {
      const w = tonartText === 'projekt' ? opt.tonart?.() ?? null : tonikaVon(/^\d+$/.test(tonartText) ? Number(tonartText) : tonartText);
      if (w === null && tonartText !== 'projekt') throw arg('tonart: a note name (a, cs, bb ...), a pitch class 0..11 or `projekt` expected');
      tonika = { wert: w };
    }
    let teile = null;
    if (note !== undefined) teile = teileDes(ziel(strom), opt.kitsOrdner);
    const dekodiere = opt.ausOrdner?.dekodiere ?? ((p: string) => dekodiereDateiAsync(p, MESS_KANDIDAT_SEKUNDEN));
    return baueMessung({ strom, teile, ...(note !== undefined ? { note } : {}), shas, tonika, pfadVon: (sha) => opt.quellPfad?.(sha, 'rack') ?? null, dekodiere });
  };

  const kitWaehlen = async (d: Record<string, unknown>): Promise<KitWaehlenAntwort> => {
    nichtGestoppt();
    const strom = stromVon(d.strom), muster = opt.musterOrdner(strom);
    if (typeof d.kit !== 'string') throw arg('kit: a kit name (`a`, or `a+b` with an extra kit) expected');
    const teile = d.kit.split('+');
    if (teile.length > 2 || teile.some((t) => !KIT_NAME.test(t))) throw new RackFehler(400, 'kit_name_ungueltig');
    if (teile.length === 2 && teile[0] === teile[1]) throw arg('the base kit and the extra kit must differ');
    let gewaehlt = d.kit;
    if (teile.length === 1) {   // a bare name keeps the extra kit the stream plays when it differs (another one than the recordings kit: when it still exists)
      const zusatz = liesZiel(muster)?.split('+')[1];
      if (zusatz !== undefined && zusatz !== teile[0]) gewaehlt = `${teile[0]}+${zusatz}`;
    }
    let alle;
    // the recordings kit may be named before the first recording, as the start of the studio does: the stream plays it as soon as it is there
    try { alle = teileDes(gewaehlt, opt.kitsOrdner, gewaehlt.split('+')[1] !== zusatzKit()); } catch (e) {
      if (gewaehlt !== d.kit && e instanceof KitFehler && e.grund === 'kit_unbekannt') { gewaehlt = teile[0]; alle = teileDes(gewaehlt, opt.kitsOrdner); } else throw e;
    }
    if (alle.some((t) => fassungVon(t.ordner) !== null)) throw new RackFehler(404, 'kit_unbekannt', 'a frozen version is no kit to play; choose the kit it was frozen from');
    schreibeZiel(muster, gewaehlt);
    const env = opt.startEnv?.();
    const start = env ? schreibeStartKit(env, teile[0], START_FLAG[strom]) : false;
    try { zugriff()?.merkeStrom?.(strom, teile[0]); } catch (e) { ctx.log({ typ: 'rack_strom_nicht_gemerkt', fehler: (e as Error).message }); }
    ctx.log({ typ: 'rack_kit_gewaehlt', strom, start_env: start });
    return { ok: true, strom, kit: gewaehlt };
  };

  const padSetzen = async (d: Record<string, unknown>): Promise<PadSetzenAntwort> => {
    nichtGestoppt();
    const strom = stromVon(d.strom), note = noteVon(d.note);
    if ((d.sha === undefined) === (d.pfad === undefined)) throw arg('exactly one of sha and pfad expected');
    if (d.name !== undefined && typeof d.name !== 'string') throw arg('name: a text expected');
    const { teil, lokal } = loeseNote(teileDes(ziel(strom), opt.kitsOrdner), note);
    let pfad: string, quelle: string;
    if (d.sha !== undefined) {
      const p = typeof d.sha === 'string' && d.sha !== '' ? opt.quellPfad?.(d.sha, 'rack') ?? null : null;
      if (p === null) throw new RackFehler(404, 'quelle_unbekannt', 'no file of the library has that sha');
      pfad = p; quelle = `datei:${d.sha as string}`;
    } else {
      pfad = innerhalb(d.pfad, (opt.ausOrdner?.erlaubt ?? erlaubteWurzeln)());
      quelle = `datei:${path.basename(pfad)}`;
    }
    let daten: Float32Array;
    try { daten = await (opt.ausOrdner?.dekodiere ?? ((p: string) => dekodiereDateiAsync(p, (KLANG_MAX_FRAMES + 24000) / 48000)))(pfad); } catch {
      throw new RackFehler(422, 'quelle_unlesbar', `${path.basename(pfad)} cannot be read as audio`);
    }
    const r = await setzePad({ teil, lokal, daten, quelle, ...(typeof d.name === 'string' ? { bank: d.name } : {}) }, vopt());
    ctx.log({ typ: 'rack_pad_gesetzt', strom, note });
    return { ok: true, note, name: r.name, fassung: r.fassung };
  };

  // Audio from memory onto consecutive pads (W4-B: the wave editor's "to rack pad", the resample, a workbench cut). Every target is checked before the first
  // pad is written; each pad is its own undo step. The callers hold the AI stop themselves.
  // `kitZiel`: the kit target to write to instead of the one the stream plays now (a resample fixes it when its take starts); `neutral`: see pad_setzen.ts
  const legePads = async (a: PadAuftrag, o: { kitZiel?: string; neutral?: boolean } = {}): Promise<PadErgebnis[]> => {
    const strom = stromVon(a.strom), note = noteVon(a.note), kit = o.kitZiel ?? ziel(strom), teile = teileDes(kit, opt.kitsOrdner);
    if (a.kit !== undefined && (typeof a.kit !== 'string' || !teile.some((t) => t.kit === a.kit))) throw arg(`kit: one of the kits stream ${strom} plays (${kit}) expected`);
    if (a.stuecke.length < 1) throw arg('nothing to put on a pad');
    if (note + a.stuecke.length - 1 > 255) throw new RackFehler(400, 'ausserhalb_bereich', `${a.stuecke.length} pads from note ${note} run past note 255`);
    const aufgaben = a.stuecke.map((s, i) => ({ ...loeseNote(teile, note + i), s, note: note + i }));
    for (const x of aufgaben) {
      const frames = x.s.daten.length >> 1;
      if (frames < 1) throw new RackFehler(422, 'quelle_unlesbar', 'the audio of a pad holds no frames');
      if (frames > KLANG_MAX_FRAMES) throw new RackFehler(422, 'ausserhalb_bereich', `a kit sound is at most ${KLANG_MAX_FRAMES / 48000} s long`);
    }
    const aus: PadErgebnis[] = [];
    for (const x of aufgaben) {
      const r = await setzePad({ teil: x.teil, lokal: x.lokal, daten: x.s.daten, quelle: x.s.quelle, ...(x.s.name !== undefined ? { bank: x.s.name } : {}), ...(o.neutral ? { neutral: true } : {}) }, vopt());
      aus.push({ note: x.note, name: r.name, fassung: r.fassung, frames: x.s.daten.length >> 1 });
    }
    ctx.log({ typ: 'rack_pads_gelegt', strom, note, anzahl: aus.length });
    return aus;
  };

  // The edit itself; the route checks the AI stop first, a learned knob (Andreas' hand) does not.
  const padEinstellenKern = async (d: Record<string, unknown>, ohneSchritt = false): Promise<PadEinstellenAntwort> => {
    const strom = stromVon(d.strom), note = noteVon(d.note);
    const aenderung: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(d)) {
      if (k === 'strom' || k === 'note') continue;
      if (!(SCHEMA2_ANFRAGE as readonly string[]).includes(k) && !SCHEMA3_SCHLUESSEL.includes(k)) throw new RackFehler(400, 'parameter_unbekannt', `${k} is no pad parameter`);
      const feld = schema3Feld(k);
      const grenze = feld?.art === 'zahl' ? [feld.min, feld.max] : BEREICH[k];
      if (grenze && v !== null && typeof v === 'number' && (v < grenze[0] || v > grenze[1])) throw new RackFehler(400, 'ausserhalb_bereich', `${k} must be from ${grenze[0]} to ${grenze[1]}`);
      aenderung[k] = v;
    }
    if (Object.keys(aenderung).length === 0) throw arg(`give at least one of ${[...SCHEMA2_ANFRAGE, ...SCHEMA3_SCHLUESSEL].join(', ')} (null removes a key)`);
    const { teil, lokal } = loeseNote(teileDes(ziel(strom), opt.kitsOrdner), note);
    const r = await stelleKlangEin({ name: teil.kit, pad: lokal, ...aenderung } as Parameters<typeof stelleKlangEin>[0], vopt(), ohneSchritt);
    ctx.log({ typ: 'rack_pad_eingestellt', strom, note });
    return { ok: true, note, params: paramsVon(r.klang), schema: r.schema, fassung: r.fassung };
  };

  const padEinstellen = async (d: Record<string, unknown>): Promise<PadEinstellenAntwort> => { nichtGestoppt(); return padEinstellenKern(d); };

  // One hit of the pad through the core, as the pattern would play it (the pad's own parameters from kit.json apply there). The velocity is MIDI 1..127 on the
  // request side (the UI posts 100) and a fraction 0..1 on the wire. It sounds, so the AI stop holds it; an unknown pad answers 404 before anything is sent.
  const anspielen = async (d: Record<string, unknown>): Promise<AnspielenAntwort> => {
    nichtGestoppt();
    const strom = stromVon(d.strom), note = noteVon(d.note);
    let vel = 100;
    if (d.vel !== undefined) {
      if (typeof d.vel !== 'number' || !Number.isFinite(d.vel)) throw arg('vel: a number from 1 to 127 expected');
      vel = d.vel;
    }
    if (vel < 1 || vel > 127) throw new RackFehler(400, 'ausserhalb_bereich', 'vel must be from 1 to 127');
    ziel(strom);   // no kit target: 404 kit_unbekannt, not an unknown pad
    if (!noten(strom)?.includes(note)) throw new RackFehler(404, 'pad_unbekannt', `the kit of stream ${strom} has no pad on note ${note}`);
    ctx.sende('/erz/pad', { strom, note, velocity: vel / 127 });
    // the core does not report a hit of `/erz/pad` as /e/pad, so REC would not hear the mouse; only the player's clicks are a take, never a call of Cypher
    if (ctx.quelle() === 'andreas') opt.klick?.(strom, note, Math.round(vel));
    return { ok: true };
  };

  const auswahl = async (d: Record<string, unknown>): Promise<AuswahlAntwort> => {
    const strom = stromVon(d.strom), note = noteVon(d.note);
    const gilt = d.treffer === true ? lernen.schlage(strom, note) : lernen.waehle(strom, note, d.leer === true) ? note : null;
    if (gilt === null) throw new RackFehler(404, 'pad_unbekannt', `the kit of stream ${strom} has no pad on note ${note}`);
    return { ok: true, note: gilt };
  };

  const rueckgaengig = async (d: Record<string, unknown>): Promise<RueckgaengigAntwort> => {
    nichtGestoppt();
    const strom = stromVon(d.strom);
    const teile = teileDes(ziel(strom), opt.kitsOrdner);
    // the part that was edited last is undone (the stream may play a base and an extra kit)
    const jungster = [...teile].sort((x, y) => letzterSchritt(y.ordner) - letzterSchritt(x.ordner))[0];
    await inReihe(jungster.ordner, () => macheRueckgaengig(jungster.ordner, opt.kitsOrdner, jungster.kit));
    ctx.log({ typ: 'rack_rueckgaengig', strom });
    return { ok: true, verbleibend: Math.min(VERLAUF_MAX, teile.reduce((s, t) => s + zaehleSchritte(t.ordner), 0)) };
  };

  // the learn side: the occupied notes of the kit and the edit as Andreas' hand (a later value of one knob movement leaves no undo step of its own)
  const noten = (strom: RackStrom): number[] | null => {
    try {
      const teile = teileDes(ziel(strom), opt.kitsOrdner);
      return teile.flatMap((t) => (liesRohKit(t.ordner)?.klaenge ?? []).map((k) => t.versatz + k.note)).sort((a, b) => a - b);
    } catch { return null; }
  };
  const lernen = new RackLernen({
    noten,
    stelle: async (strom, note, koerper, ohneSchritt) => { await padEinstellenKern({ strom, note, ...koerper }, ohneSchritt); },
    log: (z) => ctx.log(z),
  });

  const resample = resampleKern({ haken: () => opt.aufnahme, strom: stromVon, note: noteVon, nichtGestoppt, legePads, log: (z) => ctx.log(z),
    kitZiel: (strom, note) => { const k = ziel(strom); loeseNote(teileDes(k, opt.kitsOrdner), note); return k; } });
  const padAusSchnitt = padAusSchnittKern({ ordner: () => opt.schnittOrdner?.() ?? {}, legePads, nichtGestoppt });

  const post = (f: (d: Record<string, unknown>) => Promise<unknown>): Route['handler'] => (q, a) => antworte(q, a, async () => f(await koerperLesen(q)));
  const routen = (): Route[] => [
    { ...RACK_ROUTEN.zustand, schutz: 'offen', handler: (q, a, url) => antworte(q, a, () => zustand(url)) },
    { ...RACK_ROUTEN.kit_waehlen, schutz: 'fremdePost', handler: post(kitWaehlen) },
    { ...RACK_ROUTEN.pad_setzen, schutz: 'fremdePost', handler: post(padSetzen) },
    { ...RACK_ROUTEN.pad_einstellen, schutz: 'fremdePost', handler: post(padEinstellen) },
    { ...RACK_ROUTEN.rueckgaengig, schutz: 'fremdePost', handler: post(rueckgaengig) },
    { ...RACK_ROUTEN.auswahl, schutz: 'fremdePost', handler: post(auswahl) },
    { methode: 'GET', pfad: '/rack/messung', schutz: 'offen', handler: (q, a, url) => antworte(q, a, () => messung(url)), nurAgent: 'Diagnose: level and cost readout of the rack for the agent and the gate, no page control' },
    { ...RACK_ROUTEN.anspielen, schutz: 'fremdePost', handler: post(anspielen) },
    { ...RACK_ROUTEN.resample, schutz: 'fremdePost', handler: post(resample.nimm) },
    { ...RACK_ROUTEN.pad_aus_schnitt, schutz: 'fremdePost', handler: post(padAusSchnitt) },
  ];
  // a pad hit of the core goes to the pages at once (`rack_pad` on /strom): the rack lights and selects it; the 250 ms poll would be felt
  const ereignis = (adresse: string, f: Record<string, unknown>): void => {
    resample.ereignis(adresse, f);
    const t = adresse === '/e/pad' ? standardTreffer(f) : null;
    if (t && stroeme.includes(t.strom)) ctx.verteile({ a: 'rack_pad', f: { strom: t.strom, note: t.ton, vel: t.vel } });
  };
  const kits = (): Record<string, string> => Object.fromEntries(stroeme.flatMap((st) => { const z = liesZiel(opt.musterOrdner(st)); return z === null ? [] : [[String(st), z]]; }));
  return { name: 'rack', routen, lernen, legePads, ereignis, kits, waehleKit: (strom, kit) => kitWaehlen({ strom, kit }) };
}
