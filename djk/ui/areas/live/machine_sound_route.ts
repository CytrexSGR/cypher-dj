// The sounds of a TAKT-16.
//   POST /maschine/klang {platz, spur, name?, and exactly ONE of: path (audio file), file ("<sample root>/<path>"), sha (catalogue sample), loop,
//        module (+stem), cut (+slice, from 0), pad: {kit, note} (a core kit), factory ("<kit>/<file>"), from (another track of this machine),
//        step: -1|1 (the previous or next sound of the same folder, kit role or cut), start and/or end (0..1 of the source: trim, cut again from
//        the source)} -> {ok, rev, gruppe_id, changed, sounds: [{spur, name, graph}], note?}; one undo step; notes, knobs and strip of the track stay.
//        slices: 4|8|16|32|64 (alone or with a source) makes it a break track: the sound is cut into slices (a sampler cut keeps its own), the Mode
//        knob plays the slice of the note and the notes of the track take the slice at their place (an empty track gets the slices in order in
//        pattern 1); slices: 0 goes back to one hit on note 60. A sound loaded onto a break track is sliced too.
//        At most 30 s play: a trim over that keeps the handle it was given and moves the other one, a longer source says so in `note`
//   POST /maschine/kit {platz, kit: "<factory kit>" | folder: "<drum folder>"} fills the tracks by role, one undo step; a role without a sound keeps
//        what the track has, and so does a track that got a sound of its own while the kit was being cut -> {..., changed, sounds, missing: [role],
//        failed: [text], note?}; `sounds` names only the tracks of the machine that take one, `note` says when nothing changed
//   GET  /maschine/klang?platz=&spur=  -> {platz, spur, takt, graph, sample: null | {name, source, frames, start, end, peaks, step}}
//   GET  /maschine/kits                -> {standard, kits: [{slug, name, sounds: [{role, name}]}], breaks: [{factory, label, file, name, bpm, bars,
//                                         slices, genre, part, feel}]}: the factory breaks (sampler/bar_breaks.ts); `factory` is what a track takes,
//                                         `label` what the track is called
// The sound is a cut beside the sampler's (sampler/bar_sound.ts), the track gets its graph by the command maschine_klang. The core takes the
// new graph with the next playback: the other tracks play on, the changed track sounds it from its next hit (a hit that is sounding is faded out).
import fs from 'node:fs';
import path from 'node:path';
import type { Projekt, Spur } from '../../project/model.ts';
import { istTaktGraph, MASCHINEN_ZELLEN, TAKT_GRAPH } from '../../project/model_types.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';
import { liesSchnitt, loesePfadQuelle, SchnittFehler, samplerOrdner, type Schnitt } from '../../sampler/schnitt.ts';
import { neighbour, prepareSound, rangeOf, soundList, soundOf, soundSlices, sourcePeaks, type Klang, type KlangOrdner } from '../../sampler/bar_sound.ts';
import { factoryFolder, factoryKits, factorySlots, kitFromFolder, STANDARD_KIT, TAKT_ROLES } from '../../sampler/bar_kits.ts';
import { BREAKS_FOLDER, breakLabel, breakRef, factoryBreaks, type BreakLog } from '../../sampler/bar_breaks.ts';
import { TAKT_FRAMES_MAX } from '../../sampler/bar.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { ganz, nurFelder, platzVon, ungueltig, type PlatzNr } from './machine_arg.ts';
import { maschineAm } from './machine_am.ts';

type Quelle = 'andreas' | 'cypher';
type Maschine = NonNullable<ReturnType<typeof maschineAm>>;
export type KlangHost = {
  schreibe(platz: PlatzNr, quelle: Quelle, label: string, plane: (p: Projekt) => Record<string, unknown>[], schlank?: boolean, anfang?: boolean): Promise<Antwort>;
  maschineDa(p: Projekt, platz: PlatzNr): Maschine;
  brauchLive(): { projekt: Projekt };
  ki(quelle: Quelle): void;
  ordner(): KlangOrdner;
};

const QUELLEN = ['path', 'file', 'sha', 'loop', 'module', 'cut', 'pad', 'factory', 'from'] as const;
const KLANG_FELDER = ['platz', 'spur', 'name', 'stem', 'slice', 'slices', 'step', 'start', 'end', ...QUELLEN];
const SLICE_ZAHLEN = [0, 4, 8, 16, 32, 64];

const alsProjFehler = (e: unknown): never => {
  if (e instanceof SchnittFehler) throw new ProjFehler(e.code, e.grund, { text: e.text });
  throw e;
};
const sicher = <T>(f: () => T): T => { try { return f(); } catch (e) { return alsProjFehler(e); } };
const text = (v: unknown, was: string): string => (typeof v === 'string' && v !== '' ? v : ungueltig(`${was}: a text expected`));

/** The source of a request that names one (not step, not trim, not from). */
function quelleAus(d: Record<string, unknown>, o: KlangOrdner): Klang {
  const name = d.name === undefined ? {} : { name: text(d.name, 'name') };
  if (d.path !== undefined) return { quelle: { art: 'pfad', ref: text(d.path, 'path') }, ...name };
  if (d.file !== undefined) return { quelle: { art: 'datei', ref: text(d.file, 'file') }, ...name };
  if (d.sha !== undefined) return { quelle: { art: 'katalog', ref: text(d.sha, 'sha') }, ...name };
  if (d.loop !== undefined) return { quelle: { art: 'loop', ref: text(d.loop, 'loop') }, ...name };
  if (d.module !== undefined) return { quelle: { art: 'modul', ref: text(d.module, 'module'), ...(d.stem !== undefined ? { stem: text(d.stem, 'stem') } : {}) }, ...name };
  if (d.factory !== undefined) return { quelle: { art: 'factory', ref: text(d.factory, 'factory') }, ...name };
  if (d.pad !== undefined) {
    const p = d.pad as { kit?: unknown; note?: unknown } | null;
    if (!p || typeof p.kit !== 'string' || !Number.isInteger(p.note)) return ungueltig('pad: {kit, note} expected');
    return { quelle: { art: 'pad', ref: `${p.kit}/${p.note as number}` }, ...name };
  }
  const id = text(d.cut, 'cut');
  if (d.slice === undefined) return { quelle: { art: 'cut', ref: id }, ...name };
  const s = liesSchnitt(id, { ordner: o.sampler ?? samplerOrdner() });
  if (!s) throw new ProjFehler(404, 'schnitt_unbekannt', { text: `cut ${id} does not exist` });
  const k = d.slice;
  if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k >= s.grenzen.length - 1) return ungueltig(`slice: 0..${s.grenzen.length - 2} expected`);
  return { quelle: { art: 'cut', ref: id }, ausschnitt: [s.grenzen[k], s.grenzen[k + 1]], name: `${s.name} ${k + 1}`, ...name };
}

/** The new cut of a trim request: the handle not given stays where it is. */
function getrimmt(d: Record<string, unknown>, s: Schnitt): Klang {
  const frames = s.quelle_frames ?? s.frames, [von, bis] = s.ausschnitt ?? [0, frames];
  const zahl = (v: unknown, sonst: number): number => {
    if (v === undefined) return sonst;
    return typeof v === 'number' && v >= 0 && v <= 1 ? v : ungueltig('start, end: a number from 0 to 1 (part of the source) expected');
  };
  let start = zahl(d.start, von / frames), end = zahl(d.end, bis / frames);
  if (!((end - start) * frames >= 480)) return ungueltig('start and end: at least 10 ms of the source must remain');
  // over 30 s the handle that was given stays and the other one follows, so the window can be moved along a long source
  if ((end - start) * frames > TAKT_FRAMES_MAX) {
    if (d.start === undefined) start = end - TAKT_FRAMES_MAX / frames; else end = start + TAKT_FRAMES_MAX / frames;
  }
  const ausschnitt = rangeOf(start, end, frames);
  return { quelle: s.quelle, name: s.name, ...(ausschnitt ? { ausschnitt } : {}) };
}

// When the hand or the agent last put a sound on a track: a kit that was asked for before that leaves the track alone.
const einzeln = new Map<string, number>();
let stand = 0;

const taktSpur = (e: Maschine, nr: number): Spur => {
  if (nr > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
  const s = e.spuren[nr - 1], g = s.geraet as { name?: string; graph?: string } | undefined;
  if (g?.name !== 'bk' || !istTaktGraph(g.graph)) throw new ProjFehler(409, 'kein_takt_klang', { text: `track ${nr} plays no TAKT voice; a sample goes on a TAKT track` });
  return s;
};
const graphVon = (s: Spur): string => (s.geraet as { graph: string }).graph;
/** A break track: a sample whose Mode knob plays the slice of the note. */
export const spieltScheiben = (s: Pick<Spur, 'geraet'>): boolean =>
  (s.geraet as { parameter?: Record<string, number> } | undefined)?.parameter?.k1 === 1 && !!(s.geraet as { graph?: string }).graph?.startsWith('tk-');

/** A break track that gets a sound cut into as many slices as it has: its notes, the chop, mean the same there and stay. */
export const keepsChop = (s: Pick<Spur, 'geraet'>, slices: number, o: KlangOrdner): boolean =>
  slices > 0 && spieltScheiben(s) && soundSlices(graphVon(s as Spur), o) === slices;

// Every note of the track gets a new pitch when the track changes between one hit and slices: on, the slice at its place in the pattern (the rhythm
// plays the break in order); off, the hit pitch `hit`. A track without any pattern gets one in slot 1: the slices in order, one per 1/16.
// `bySteps`: a slice is a sixteenth (a factory break), so a note takes the slice of its step and a longer pattern plays the break again; without it
// the slices are spread over the length of the pattern (a sample of the player's own, cut into any number).
export function tonBefehle(s: Spur, slices: number, hit = 60, bySteps = false): Record<string, unknown>[] {
  const aus: Record<string, unknown>[] = [];
  (s.mzellen ?? []).forEach((z, i) => {
    if (!z || z.noten.length === 0) return;
    const slice = (beat: number): number => bySteps ? Math.floor(beat * 4 + 1e-6) % slices
      : Math.min(slices - 1, Math.floor((beat / z.laenge_beats) * slices + 1e-6));
    const noten = z.noten.map((n) => ({ ...n, ton: slices ? slice(n.beat) : hit }));
    if (noten.some((n, k) => n.ton !== z.noten[k].ton)) aus.push({ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: i + 1, zelle: { ...z, noten } });
  });
  if (slices && !(s.mzellen ?? []).some((z) => z !== null && z !== undefined)) {
    const noten = Array.from({ length: Math.min(slices, 128) }, (_, k) => ({ beat: k / 4, laenge: 0.25, ton: k, vel: 100 }));
    aus.push({ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot: 1, zelle: { name: 'P1', farbe: 0, art: 'midi', laenge_beats: Math.min(32, noten.length / 4), noten } });
  }
  return aus;
}

/** POST /maschine/klang */
export async function klangRoute(d: Record<string, unknown>, h: KlangHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, KLANG_FELDER);
  const platz = platzVon(d), spur = ganz(d, 'spur', 1, MASCHINEN_ZELLEN);
  const was = [...QUELLEN.filter((k) => d[k] !== undefined), ...(d.step !== undefined ? ['step'] : []), ...(d.start !== undefined || d.end !== undefined ? ['trim'] : [])];
  if (d.slices !== undefined && !SLICE_ZAHLEN.includes(d.slices as number)) ungueltig(`slices: one of ${SLICE_ZAHLEN.join(', ')} expected (0 = one hit)`);
  const nurScheiben = d.slices !== undefined && was.length === 0;   // switch the sound of the track between one hit and slices
  if (was.length !== 1 && !nurScheiben) ungueltig(`exactly one of ${QUELLEN.join(', ')}, step, start/end or slices expected`);
  if (d.step !== undefined && d.step !== 1 && d.step !== -1) ungueltig('step: -1 or 1 expected');
  if (d.slice !== undefined && d.cut === undefined) ungueltig('slice: only with cut');
  if (d.stem !== undefined && d.module === undefined) ungueltig('stem: only with module');
  h.ki(quelle);
  h.brauchLive();
  const o = h.ordner();
  let gelegt: { graph: string; name: string } | null = null, changed = false, note: string | undefined;
  let modus: 'slice' | 'hit' | undefined, befehleNoten: Record<string, unknown>[] = [];
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: sound on track ${spur}`, (p) => {
    const e = h.maschineDa(p, platz), ziel = taktSpur(e, spur);
    let graph: string, name: string;
    note = undefined; modus = undefined; befehleNoten = [];
    // a break track stays sliced when its sound changes; `slices` switches it
    const n = (d.slices as number | undefined) ?? (spieltScheiben(ziel) ? soundSlices(graphVon(ziel), o) : 0);
    if (nurScheiben) {
      const jetzt = soundOf(graphVon(ziel), o);
      if (!jetzt) throw new ProjFehler(409, 'kein_klang', { text: `track ${spur} has no sample to slice` });
      const ausschnitt = jetzt.ausschnitt;
      const r = sicher(() => prepareSound({ quelle: jetzt.quelle, name: jetzt.name, ...(ausschnitt ? { ausschnitt } : {}), ...(n ? { slices: n } : {}) }, o));
      graph = r.graph; name = r.schnitt.name;
      modus = n ? 'slice' : 'hit';
      if (spieltScheiben(ziel) !== !!n || (n && soundSlices(graphVon(ziel), o) !== r.schnitt.grenzen.length - 1))
        befehleNoten = tonBefehle(ziel, n ? r.schnitt.grenzen.length - 1 : 0);
    } else if (d.from !== undefined) {
      const von = taktSpur(e, ganz(d, 'from', 1, MASCHINEN_ZELLEN));
      const s = soundOf(graphVon(von), o);
      if (!s) throw new ProjFehler(409, 'kein_klang', { text: `track ${String(d.from)} has no sample` });
      graph = graphVon(von); name = s.name;
      // it plays the same sound: slices stay slices and one hit stays one hit; a track that changes between the two gets its notes anew
      const count = spieltScheiben(von) ? soundSlices(graph, o) : 0;
      if (!!count !== spieltScheiben(ziel)) modus = count ? 'slice' : 'hit';
      if (modus || (count && !keepsChop(ziel, count, o)))
        befehleNoten = tonBefehle(ziel, count, 60, s.quelle.art === 'factory' && s.quelle.ref.startsWith(`${BREAKS_FOLDER}/`));
    } else {
      const jetzt = soundOf(graphVon(ziel), o);
      let k: Klang | null;
      if (d.step !== undefined) {
        k = sicher(() => neighbour(jetzt, spur, d.step as -1 | 1, o));
        if (!k) throw new ProjFehler(409, 'kein_klang', { text: 'there is no other sound to step to for this one' });
      } else if (d.start !== undefined || d.end !== undefined) {
        if (!jetzt) throw new ProjFehler(409, 'kein_klang', { text: `track ${spur} has no sample to trim` });
        k = getrimmt(d, jetzt);
      } else k = sicher(() => quelleAus(d, o));
      const r = sicher(() => prepareSound(n ? { ...(k as Klang), slices: n } : (k as Klang), o));
      if (d.slices !== undefined) {
        const count = n ? r.schnitt.grenzen.length - 1 : 0;
        modus = n ? 'slice' : 'hit';
        if (!keepsChop(ziel, count, o)) befehleNoten = tonBefehle(ziel, count, 60, k!.quelle.art === 'factory' && k!.quelle.ref.startsWith(`${BREAKS_FOLDER}/`));
      }
      graph = r.graph; name = r.schnitt.name;
      if (d.start === undefined && d.end === undefined && (r.schnitt.quelle_frames ?? 0) > TAKT_FRAMES_MAX)
        note = `${name} is longer than 30 s, only 30 s of it play: drag an end of the waveform to choose which`;
    }
    gelegt = { graph, name };
    einzeln.set(ziel.id, ++stand);
    const umschalten = modus !== undefined && (modus === 'slice') !== spieltScheiben(ziel);
    changed = graph !== graphVon(ziel) || umschalten || befehleNoten.length > 0;
    return changed ? [{ befehl: 'maschine_klang', spur_id: ziel.id, graph, ...(modus ? { modus } : {}) }, ...befehleNoten] : [];
  }, true);
  if (a.code !== 200 || !gelegt) return a;
  return { code: 200, j: { ...(a.j as object), changed, sounds: [{ spur, ...(gelegt as { graph: string; name: string }) }], ...(note ? { note } : {}) } };
}

type Fach = { spur: number; graph: string; name: string };
export type KitKlaenge = { sounds: Fach[]; missing: string[]; failed: string[] };
const luft = (): Promise<void> => new Promise((ok) => { setImmediate(ok); });

/** Cuts the sounds of one kit, one at a time with the event loop free between them (the page server also serves the running studio). */
export async function bereiteKit(klaenge: (Klang | null)[], o: KlangOrdner): Promise<KitKlaenge> {
  const sounds: Fach[] = [], missing: string[] = [], failed: string[] = [];
  for (let i = 0; i < klaenge.length && i < TAKT_ROLES.length; i++) {
    const k = klaenge[i];
    if (!k) { missing.push(TAKT_ROLES[i].id); continue; }
    try {
      const r = prepareSound(k, o);
      sounds.push({ spur: i + 1, graph: r.graph, name: r.schnitt.name });
    } catch (e) {
      if (!(e instanceof SchnittFehler)) throw e;
      failed.push(`${TAKT_ROLES[i].name}: ${e.text}`);
    }
    await luft();
  }
  return { sounds, missing, failed };
}

/** The sounds of a factory kit per track; null when there is no kit of that name. */
export function fabrikKlaenge(slug: unknown, o: KlangOrdner): (Klang | null)[] | null {
  const kit = factoryKits(o.werk ?? factoryFolder()).find((k) => k.slug === slug);
  return kit ? factorySlots(kit).map((s) => (s ? { quelle: { art: 'factory' as const, ref: `${kit.slug}/${s.file}` }, name: s.name } : null)) : null;
}

/** POST /maschine/kit */
export async function kitRoute(d: Record<string, unknown>, h: KlangHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'kit', 'folder']);
  const platz = platzVon(d);
  if ((d.kit === undefined) === (d.folder === undefined)) ungueltig('exactly one of kit (a factory kit) and folder (a drum folder) expected');
  h.ki(quelle);
  const o = h.ordner(), seit = stand;
  h.maschineDa(h.brauchLive().projekt, platz);
  let klaenge: (Klang | null)[], label: string;
  if (d.kit !== undefined) {
    const k = fabrikKlaenge(d.kit, o);
    if (!k) throw new ProjFehler(404, 'kit_unbekannt', { text: `there is no factory kit ${String(d.kit)}` });
    klaenge = k; label = String(d.kit);
  } else {
    const dir = sicher(() => loesePfadQuelle(text(d.folder, 'folder'), { erlaubt: o.erlaubt }));
    if (!fs.statSync(dir).isDirectory()) ungueltig('folder: a folder expected');
    klaenge = kitFromFolder(dir).map((f) => (f ? { quelle: { art: 'pfad' as const, ref: f } } : null));
    label = path.basename(dir);
    if (klaenge.every((k) => !k)) throw new ProjFehler(422, 'kit_leer', { text: `${label} holds no file whose name says which drum it is (kick, snare, clap, hat, ride ...)` });
  }
  const kit = await bereiteKit(klaenge, o);
  let sounds = kit.sounds, changed = false, kept: number[] = [];
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: kit ${label}`.slice(0, 80), (p) => {
    const e = h.maschineDa(p, platz);
    // in a free box a break track is its own instrument, not a drum of a kit: it stays
    kept = e.m.typ === 'frei' ? kit.sounds.filter((x) => e.spuren[x.spur - 1] && spieltScheiben(e.spuren[x.spur - 1])).map((x) => x.spur) : [];
    // the sounds of the kit that a track of this machine takes: a box has the tracks it has, and not all of them are drums
    sounds = kit.sounds.filter((x) => {
      const s = e.spuren[x.spur - 1], g = s?.geraet as { name?: string; graph?: string } | undefined;
      return !kept.includes(x.spur) && g?.name === 'bk' && istTaktGraph(g.graph) && (einzeln.get(s.id) ?? 0) <= seit;
    });
    const befehle = sounds.filter((x) => graphVon(e.spuren[x.spur - 1]) !== x.graph).flatMap((x): Record<string, unknown>[] => {
      const s = e.spuren[x.spur - 1];   // a kit is one-shots: a break track goes back to hits
      return spieltScheiben(s) ? [{ befehl: 'maschine_klang', spur_id: s.id, graph: x.graph, modus: 'hit' }, ...tonBefehle(s, 0)]
        : [{ befehl: 'maschine_klang', spur_id: s.id, graph: x.graph }];
    });
    changed = befehle.length > 0;
    return befehle;
  }, true);
  const nothing = changed ? '' : `Nothing changed: ${sounds.length ? 'the drum tracks have the sounds of this kit already' : 'no track here takes a drum sound'}.`;
  const note = [nothing, kept.length ? `The break on track ${kept.join(', ')} stays as it is` : ''].filter(Boolean).join(' ') || undefined;
  return a.code === 200 ? { code: 200, j: { ...(a.j as object), ...kit, sounds, changed, ...(note ? { note } : {}) } } : a;
}

/** The sixteen sample graphs of a new TAKT-16 from a factory kit; undefined when the kit cannot be made (the machine then starts on the
 *  placeholder, and `log` says why). */
export async function neueKlaenge(slug: string, o: KlangOrdner, log: (x: Record<string, unknown>) => void): Promise<string[] | undefined> {
  const klaenge = fabrikKlaenge(slug, o);
  if (!klaenge) { log({ ereignis: 'takt_kit_fehlt', kit: slug }); return undefined; }
  try {
    const kit = await bereiteKit(klaenge, o);
    if (kit.failed.length > 0) log({ ereignis: 'takt_kit_unvollstaendig', kit: slug, fehler: kit.failed });
    return kit.sounds.length === 0 ? undefined : TAKT_ROLES.map((_, i) => kit.sounds.find((s) => s.spur === i + 1)?.graph ?? TAKT_GRAPH);
  } catch (e) { log({ ereignis: 'takt_kit_fehler', kit: slug, text: String(e) }); return undefined; }
}

const woher = (s: Schnitt): string => {
  const q = s.quelle;
  if (q.art === 'factory') return q.ref.startsWith(`${BREAKS_FOLDER}/`) ? 'factory breaks' : `factory kit ${q.ref.split('/')[0]}`;
  if (q.art === 'pfad' || q.art === 'datei') return `folder ${path.basename(path.dirname(q.ref))}`;
  if (q.art === 'katalog') return 'library';
  if (q.art === 'pad') return `kit ${q.ref.split('/')[0]}`;
  if (q.art === 'cut') return `cut ${q.ref}`;
  return `${q.art === 'modul' ? 'module' : 'loop'} ${q.ref}`;
};

/** GET /maschine/klang?platz=&spur= */
export function klangLesen(url: URL, h: KlangHost): Antwort {
  const d = { platz: Number(url.searchParams.get('platz') ?? NaN), spur: Number(url.searchParams.get('spur') ?? NaN) };
  const platz = platzVon(d), spur = ganz(d, 'spur', 1, MASCHINEN_ZELLEN);
  const e = h.maschineDa(h.brauchLive().projekt, platz);
  if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
  const g = e.spuren[spur - 1].geraet as { name?: string; graph?: string } | undefined;
  const takt = g?.name === 'bk' && istTaktGraph(g.graph);
  const o = h.ordner(), s = takt ? soundOf(g!.graph, o) : null;
  let sample: Record<string, unknown> | null = null;
  if (s) {
    const frames = s.quelle_frames ?? s.frames, [von, bis] = s.ausschnitt ?? [0, frames];
    const liste = sicher(() => soundList(s, spur, o));
    const anteil = (x: number): number => Math.round((x / frames) * 1e4) / 1e4;
    sample = { name: s.name, source: woher(s), frames, start: anteil(von), end: anteil(bis), peaks: sourcePeaks(s, o),
      step: liste.index >= 0 ? { index: liste.index + 1, count: liste.klaenge.length } : null, slices: spieltScheiben(e.spuren[spur - 1]) ? s.grenzen.length - 1 : 0 };
  }
  return { code: 200, j: { platz, spur, takt, graph: g?.graph ?? null, sample } };
}

/** GET /maschine/kits */
export function kitsLesen(werk: string = factoryFolder(), log?: BreakLog): Antwort {
  const kits = factoryKits(werk).map((k) => ({ slug: k.slug, name: k.name, sounds: k.sounds.map((s) => ({ role: s.role, name: s.name })) }));
  const all = factoryBreaks(werk, log);
  return { code: 200, j: { standard: STANDARD_KIT, kits, breaks: all.map((b) => ({ factory: breakRef(b), label: breakLabel(b, all), ...b })) } };
}
