// The free box by hand, and factory boxes as data (machine_box_data.ts).
//   POST /maschine/spur {platz, aktion: 'neu' | 'weg' | 'tauschen' | 'zurueck', spur?, geraet?: 'rb338' | 'bk:<graph>', factory?: '<folder>/<file>', slices?}
//        add a track to a free box, remove one, or swap its instrument (the notes stay); 'zurueck' with `rev` (the rev a 'weg' answered) brings the
//        removed track back, also after other changes; `factory` instead of `geraet` makes a track that plays that
//        sound, with `slices` as a break track (a break that comes by 'tauschen' is cut also without it; swapped for one of the same slicing it keeps
//        the chop; onto any other track the notes take the slice of their sixteenth step); one undo step -> {ok, rev, gruppe_id, spur, zellen}
//   GET  /maschine/saetze                     -> {sets: [{id, name, text}]}: the starting sets of an empty free box
//   POST /maschine/satz {platz, satz}         fills an EMPTY free box with a starting set (tracks, sounds, patterns), one undo step
//   GET  /maschine/werkboxen                  -> {boxes: [{id, name, genre, bpm, typ, tracks}]}: the factory boxes that can be loaded here
//   POST /maschine/werkboxen {typ: 'frei' | 'takt16'}  writes one workbench module per factory box (idempotent by slug)
//   POST /maschine/modul {werk: '<box id>', platz, ersetzen?}  loads a factory box onto a place (the studio keeps its tempo; `tempo_note` says when that
//        is far from the tempo of the box, as POST /maschine/satz does)
import fs from 'node:fs';
import { neuesProjekt, type Projekt, type Spur } from '../../project/model.ts';
import { projektSlug } from '../../project/storage.ts';
import { BefehlFehler, fuehreListeAus } from '../../project/commands.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { ProjZugang } from '../proj/area.ts';
import { SchnittFehler } from '../../sampler/schnitt.ts';
import { BREAK_SLICES, prepareSound, soundSlices, type KlangOrdner } from '../../sampler/bar_sound.ts';
import { breakRef, factoryBreaks } from '../../sampler/bar_breaks.ts';
import { factoryFolder } from '../../sampler/bar_kits.ts';
import { MASCHINE_SPUREN_MAX } from '../../project/model_types.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';
import { ganz, nurFelder, platzVon, ungueltig, type PlatzNr } from './machine_arg.ts';
import { maschineAm } from './machine_am.ts';
import { boxCommands, boxProject, missingParts, readBoxes, SET_FOLDER, BOX_FOLDER, type Box, type BoxHost } from './machine_box_data.ts';
import { keepsChop, neueKlaenge, spieltScheiben, tonBefehle, type KlangHost } from './machine_sound_route.ts';
import { faceOf, trigPitch } from './machine_face.ts';

type Quelle = 'andreas' | 'cypher';
const RB_TON = 36;   // the note of a new step on a 303 unit (machine_schritt.ts)
export type BoxRouteHost = KlangHost & {
  kontext(): BoxHost['kontext'];
  zugang: ProjZugang;
  werkOrdner?: string;
  boxFolder?: string;
  bpm?(): number | null;   // the tempo the studio runs at
  log(x: Record<string, unknown>): void;
};
/** A sentence when the studio runs more than 6 per cent away from the tempo a box was made for: a break then plays with gaps or cut short. */
export const tempoNote = (name: string, madeFor: number | null | undefined, studio: number | null | undefined): { tempo_note?: string } =>
  (madeFor && studio && Math.abs(studio / madeFor - 1) > 0.06 ? { tempo_note: `${name} is made for ${madeFor} BPM, the studio runs at ${Math.round(studio * 10) / 10}` } : {});
const hostOf = (h: BoxRouteHost): BoxHost => ({ kontext: h.kontext(), werk: h.werkOrdner, ordner: h.ordner() });
const folderOf = (h: BoxRouteHost): string => h.boxFolder ?? BOX_FOLDER;
const setFolderOf = (h: BoxRouteHost): string => (h.boxFolder ? `${h.boxFolder}/sets` : SET_FOLDER);

// a refusal of a command or a cut becomes the answer of the route; the sentences of a full box or pool say what to do, so they are the text
function refused(e: unknown): never {
  if (e instanceof SchnittFehler) throw new ProjFehler(e.code, e.grund, { text: e.text });
  if (e instanceof BefehlFehler) throw new ProjFehler(e.grund === 'argument_ungueltig' ? 400 : 409, e.grund, { text: e.detail, detail: e.detail });
  throw e;
}
const sicher = <T>(f: () => T): T => { try { return f(); } catch (e) { return refused(e); } };
function withText(a: Antwort): Antwort {
  const j = a.j as { fehler?: string; detail?: string };
  return a.code !== 200 && j.detail && ['zu_viele_bk', 'maschine_voll'].includes(j.fehler ?? '') ? { code: a.code, j: { ...j, text: j.detail } } : a;
}

const slicesOf = (s: Spur | undefined, o: KlangOrdner): number => (s && spieltScheiben(s) ? soundSlices((s.geraet as { graph: string }).graph, o) : 0);

/** The count of a break that SWAP brings without `slices`: that of the break track it replaces, else the break's own. Undefined for anything else. */
function breakCut(d: Record<string, unknown>, h: BoxRouteHost, platz: PlatzNr, nr: number): number | undefined {
  if (d.slices !== undefined) return undefined;
  const o = h.ordner();
  const brk = factoryBreaks(o.werk ?? factoryFolder()).find((b) => breakRef(b) === d.factory);
  return brk && (slicesOf(h.maschineDa(h.brauchLive().projekt, platz).spuren[nr - 1], o) || brk.slices);
}

/** The device token of a request: `geraet`, or the cut of a factory sound (`cut`: what `breakCut` says when `slices` is not given). */
function deviceOf(d: Record<string, unknown>, o: KlangOrdner, cut?: number): { geraet: string; slices: number } {
  if ((d.geraet === undefined) === (d.factory === undefined)) ungueltig('exactly one of geraet (rb338 or bk:<graph>) and factory (a factory sound) expected');
  if (d.slices !== undefined && d.slices !== 0 && d.slices !== BREAK_SLICES && d.slices !== 32) ungueltig(`slices: ${BREAK_SLICES} or 32 expected`);
  const slices = (d.slices as number | undefined) ?? cut ?? 0;
  if (d.factory === undefined) {
    if (slices) ungueltig('slices: only with factory');
    if (typeof d.geraet !== 'string') ungueltig("geraet: 'rb338' or 'bk:<graph>' expected");
    return { geraet: d.geraet as string, slices: 0 };
  }
  if (typeof d.factory !== 'string' || d.factory === '') ungueltig('factory: <folder>/<file> expected');
  const r = sicher(() => prepareSound({ quelle: { art: 'factory', ref: d.factory as string }, ...(slices ? { slices } : {}) }, o));
  return { geraet: `bk:${r.graph}`, slices };
}

/** POST /maschine/spur {aktion: 'zurueck', rev}: the track the removal with that rev took comes back; a step of its own, so other changes stay. */
async function trackBack(d: Record<string, unknown>, platz: PlatzNr, h: BoxRouteHost, quelle: Quelle): Promise<Antwort> {
  if (d.spur !== undefined || d.geraet !== undefined || d.factory !== undefined || d.slices !== undefined) ungueltig('zurueck takes only rev');
  const rev = ganz(d, 'rev', 1, Number.MAX_SAFE_INTEGER);
  h.ki(quelle);
  h.brauchLive();
  let before: string[] = [];
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: bring back track`, (p) => {
    before = h.maschineDa(p, platz).spuren.map((s) => s.id);
    return [{ befehl: 'maschine_spur_zurueck', platz, rev }];
  }, true).catch(refused);
  if (a.code !== 200) return withText(a);
  const spur = h.maschineDa(h.brauchLive().projekt, platz).spuren.findIndex((s) => !before.includes(s.id)) + 1;
  return { code: 200, j: { ...(a.j as object), spur } };
}

/** POST /maschine/spur */
export async function spurRoute(d: Record<string, unknown>, h: BoxRouteHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'aktion', 'spur', 'geraet', 'factory', 'slices', 'rev']);
  const platz = platzVon(d);
  if (d.aktion === 'zurueck') return trackBack(d, platz, h, quelle);
  if (d.rev !== undefined) ungueltig("rev: only with aktion 'zurueck'");
  if (d.aktion !== 'neu' && d.aktion !== 'weg' && d.aktion !== 'tauschen') ungueltig("aktion: 'neu', 'weg', 'tauschen' or 'zurueck' expected");
  const aktion = d.aktion as 'neu' | 'weg' | 'tauschen';
  const nr = aktion === 'neu' ? 0 : ganz(d, 'spur', 1, MASCHINE_SPUREN_MAX);
  if (aktion === 'weg' && (d.geraet !== undefined || d.factory !== undefined)) ungueltig('weg takes no instrument');
  h.ki(quelle);
  h.brauchLive();
  const dev = aktion === 'weg' ? null : deviceOf(d, h.ordner(), aktion === 'tauschen' ? breakCut(d, h, platz, nr) : undefined);
  const wort = { neu: 'add track', weg: 'remove track', tauschen: 'swap instrument' }[aktion];
  let spur = nr;
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: ${wort}`, (p) => {
    const e = h.maschineDa(p, platz);
    if (aktion !== 'neu' && nr > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    if (aktion === 'weg') return [{ befehl: 'maschine_spur_weg', spur_id: e.spuren[nr - 1].id }];
    const first: Record<string, unknown> = aktion === 'neu' ? { befehl: 'maschine_spur_neu', platz, geraet: dev!.geraet }
      : { befehl: 'maschine_spur_tauschen', spur_id: e.spuren[nr - 1].id, geraet: dev!.geraet };
    spur = aktion === 'neu' ? e.spuren.length + 1 : nr;
    // away from a break the notes are slice numbers, which are no pitches: they take the pitch of one hit on the new instrument
    if (!dev!.slices && aktion === 'tauschen' && spieltScheiben(e.spuren[nr - 1])) {
      const draft = sicher(() => fuehreListeAus(p, [first], h.kontext()).projekt);
      const s = maschineAm(draft, platz)!.spuren[spur - 1];
      const ton = dev!.geraet === 'rb338' ? RB_TON : trigPitch(faceOf('frei', s, h.ordner()), 0);
      return [first, ...tonBefehle(s, 0, ton)];
    }
    if (!dev!.slices) return [first];
    // from one break to another of the same slicing only the sound changes: the chop, the motion lanes and the knobs stay (a track without any
    // pattern gets the slices in order)
    const old = aktion === 'tauschen' ? e.spuren[nr - 1] : null;
    if (old && keepsChop(old, dev!.slices, h.ordner())) {
      const graph = dev!.geraet.slice(3);
      return [...((old.geraet as { graph: string }).graph === graph ? [] : [{ befehl: 'maschine_klang', spur_id: old.id, graph }]),
        ...(old.mzellen?.some((z) => !!z) ? [] : tonBefehle(old, dev!.slices, 60, true))];
    }
    // a break track: the Mode knob plays the slice of the note, its notes take the slice of their step, an empty track gets the slices in order
    const draft = sicher(() => fuehreListeAus(p, [first], h.kontext()).projekt);
    const s = maschineAm(draft, platz)!.spuren[spur - 1];
    return [first, { befehl: 'maschine_klang', spur_id: s.id, graph: dev!.geraet.slice(3), modus: 'slice' }, ...tonBefehle(s, dev!.slices, 60, true)];
  }, true, true).catch(refused);   // an instrument placed now: its `anfang` map applies
  return a.code === 200 ? { code: 200, j: { ...(a.j as object), spur } } : withText(a);
}

/** GET /maschine/saetze */
export function saetzeLesen(h: BoxRouteHost): Antwort {
  const o = h.ordner();
  const sets = readBoxes(setFolderOf(h)).filter((b) => missingParts(b, h.werkOrdner, o).length === 0);
  return { code: 200, j: { sets: sets.map((b) => ({ id: b.id, name: b.name, text: (b as Box & { idea?: string }).idea ?? '' })) } };
}

/** POST /maschine/satz */
export async function satzRoute(d: Record<string, unknown>, h: BoxRouteHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'satz']);
  const platz = platzVon(d);
  const box = readBoxes(setFolderOf(h)).find((b) => b.id === d.satz);
  if (!box) throw new ProjFehler(404, 'argument_ungueltig', { text: `there is no starting set ${String(d.satz)}` });
  h.ki(quelle);
  h.brauchLive();
  let leftOut: string[] = [];
  const a = await h.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: ${box.name}`.slice(0, 80), (p) => {
    const e = h.maschineDa(p, platz);
    if (e.m.typ !== 'frei' || e.spuren.length > 0) throw new ProjFehler(409, 'platz_belegt', { text: 'a starting set fills an empty free box' });
    const r = sicher(() => boxCommands(p, platz, box, hostOf(h)));
    leftOut = r.leftOut;
    return r.befehle;
  }, true).catch(refused);
  return a.code === 200 ? { code: 200, j: { ...(a.j as object), ...(leftOut.length ? { left_out: leftOut } : {}), ...tempoNote(box.name, box.bpm, h.bpm?.()) } } : withText(a);
}

/** The factory boxes that can be loaded here (GET /maschine/werkboxen). */
export function werkboxenLesen(h: BoxRouteHost): Antwort {
  const o = h.ordner();
  const boxes = readBoxes(folderOf(h)).filter((b) => missingParts(b, h.werkOrdner, o).length === 0);
  return { code: 200, j: { boxes: boxes.map((b) => ({ id: b.id, name: b.name, genre: b.genre ?? '', bpm: b.bpm ?? null, typ: b.typ ?? 'frei', tracks: b.tracks.length })) } };
}

const kitGraphs = async (box: Box, h: BoxRouteHost): Promise<string[] | undefined> =>
  (box.typ === 'takt16' && box.kit ? neueKlaenge(box.kit, h.ordner(), (x) => h.log(x)) : undefined);

/** The workbench module project of a factory box, ready to be copied onto a place; throws the refusal with its sentence. */
export async function werkboxModul(id: unknown, h: BoxRouteHost): Promise<{ projekt: Projekt; name: string; bpm?: number }> {
  const box = readBoxes(folderOf(h)).find((b) => b.id === id);
  if (!box) throw new ProjFehler(404, 'argument_ungueltig', { text: `there is no factory box ${String(id)}` });
  const missing = missingParts(box, h.werkOrdner, h.ordner());
  if (missing.length) throw new ProjFehler(409, 'argument_ungueltig', { text: `${box.name} needs ${missing.join(', ')}, which this computer does not have` });
  const klaenge = await kitGraphs(box, h);
  const leer = neuesProjekt(box.name);
  leer.werkbank = { schema: 1 };
  return { projekt: sicher(() => boxProject(leer, box, hostOf(h), klaenge)).projekt, name: box.name, bpm: box.bpm };
}

// FACTORY BOXES as workbench modules: one per box of `typ`, named after its genre so the list sorts by it. Idempotent by slug like the RAWLINE
// boxes: a module under that slug is never written again. Every box is built on a stand-in first, so a refusal leaves no folder behind.
export async function legeDatenBoxen(typ: 'frei' | 'takt16', h: BoxRouteHost, quelle: Quelle): Promise<Antwort> {
  h.ki(quelle);
  const da = new Set(h.zugang.projektListe().map((e) => e.slug));
  const angelegt: { slug: string; name: string }[] = [], vorhanden: { slug: string; name: string }[] = [];
  const o = h.ordner();
  for (const box of readBoxes(folderOf(h)).filter((b) => (b.typ ?? 'frei') === typ && missingParts(b, h.werkOrdner, o).length === 0)) {
    const name = `${(box.genre ?? 'box').toUpperCase()} ${box.name}`.slice(0, 64);
    const slug = projektSlug(name);
    if (da.has(slug)) { vorhanden.push({ slug, name }); continue; }
    const klaenge = await kitGraphs(box, h);
    const baue = (leer: Projekt): Projekt => sicher(() => boxProject(leer, box, { ...hostOf(h), kontext: { ...h.kontext(), quelle } }, klaenge)).projekt;
    const attrappe = neuesProjekt(name);
    attrappe.werkbank = { schema: 1 };
    baue(attrappe);
    const neu = h.zugang.legeModul(name);
    try { h.zugang.speichereProjekt(neu.slug, baue(neu.projekt)); } catch (x) {
      try { fs.rmSync(h.zugang.projektOrdner(neu.slug), { recursive: true, force: true }); } catch { /* the original failure is the one to report */ }
      throw x;
    }
    da.add(neu.slug);
    angelegt.push({ slug: neu.slug, name });
  }
  return { code: 200, j: { angelegt, vorhanden } };
}
