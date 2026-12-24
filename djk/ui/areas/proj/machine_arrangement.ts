// Machine to arrangement, the routes (plan 2026-12-03-maschine-s6-produktion, S6.7; registered by areas/proj/area.ts):
//   GET  /proj/maschinen                -> {quellen: [{art: 'live', platz, typ, name, muster: number[], laeufe: number} | {art: 'modul', slug, typ,
//   name, muster}]}
//        the machines that can be written into an arrangement: the four places of the live container and every workbench module that holds a machine. Read from
//        the project files, no project is opened; `muster` = the slots (1..16) with at least one cell; `laeufe` = the runs of the launch history of the place
//   POST /proj/maschine_arrangement {rev, quelle: {art: 'live', platz} | {art: 'modul', slug}, kette?: number[], lauf?: number, ab_beat?, gruppe_id?}
//        exactly one of `kette` (1..64 pattern numbers) and `lauf` (the `nr` of a run of GET /maschine/verlauf, live source only). The open project
//        is the target and
//        must not be the live container (`kein_produktionsprojekt`). One undo step labelled `Machine to arrangement`, `rev` checked; answers {rev,
//        projekt, bericht}
// Pure parts: `maschinenQuellen(zugang)` and `maschineArrangementSchreiben(zugang, d, quelle)` take the ProjZugang, so tests need no server.
import fs from 'node:fs';
import path from 'node:path';
import type { Route } from '../../http/router.ts';
import { BefehlFehler } from '../../project/commands.ts';
import { maschineAmPlatz } from '../../project/commands_machine.ts';
import { masterBeats, MaschinenFehler } from '../../project/machine_ausrollen.ts';
import { ketteZuAbschnitten, maschineZuArrangement, type Abschnitt } from '../../project/machine_arrangement.ts';
import { laufZuAbschnitten, leseDatei, leereDatei, type VerlaufDatei } from '../../project/machine_history.ts';
import { MASCHINEN_ZELLEN, type Gruppe, type Maschine, type Projekt, type Spur } from '../../project/model.ts';
import { ProjFehler, type Antwort } from './session.ts';
import type { ProjZugang } from './area.ts';
import { LIVE_SLUG, rastend } from './session_helpers.ts';
import { isPlaceNumber, PLACE_EXPECTED, type PlatzNr } from '../live/machine_arg.ts';
import { pultPlaceIds, pultPlaceNumbers } from '../../../contract/pult.ts';

type Quelle = 'andreas' | 'cypher';
type Platz = PlatzNr;
const PLAETZE = pultPlaceNumbers;
const VERLAUF_DATEI = 'maschine_verlauf.json';

export type MaschinenQuelleEintrag =
  | { art: 'live'; platz: Platz; typ: string; name: string; muster: number[]; laeufe: number }
  | { art: 'modul'; slug: string; typ: string; name: string; muster: number[] };

const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { detail: text }); };
function nurFelder(d: Record<string, unknown>, erlaubt: readonly string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
}
const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

// the tracks of a machine in machine order, with the group
function maschineVon(p: Projekt, platz: Platz): { g: Gruppe; m: Maschine; spuren: Spur[] } | null {
  let g: Gruppe;
  try { g = maschineAmPlatz(p, platz); } catch (e) { if (e instanceof BefehlFehler) return null; throw e; }
  if (!g.maschine) return null;
  return { g, m: g.maschine, spuren: p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen) };
}
const musterMit = (spuren: Spur[]): number[] =>
  Array.from({ length: MASCHINEN_ZELLEN }, (_, i) => i + 1).filter((n) => spuren.some((s) => (s.mzellen?.[n - 1] ?? null) !== null));

// the launch history of the live container, read from its side file (a missing or broken file is an empty history)
export function verlaufDatei(zugang: ProjZugang): VerlaufDatei {
  try { return leseDatei(JSON.parse(fs.readFileSync(path.join(zugang.projektOrdner(LIVE_SLUG), VERLAUF_DATEI), 'utf8'))); } catch { return leereDatei(); }
}
function liesOderNull(zugang: ProjZugang, slug: string): Projekt | null { try { return zugang.liesProjekt(slug); } catch { return null; } }

export function maschinenQuellen(zugang: ProjZugang): { quellen: MaschinenQuelleEintrag[] } {
  const quellen: MaschinenQuelleEintrag[] = [];
  const live = liesOderNull(zugang, LIVE_SLUG);
  if (live?.live) {
    const v = verlaufDatei(zugang);
    for (const platz of PLAETZE) {
      const e = maschineVon(live, platz);
      if (e) quellen.push({ art: 'live', platz, typ: e.m.typ, name: `Live ${pultPlaceIds[platz - 1]}`, muster: musterMit(e.spuren),
        laeufe: (v.plaetze[String(platz)] ?? []).length });
    }
  }
  for (const eintrag of zugang.projektListe()) {
    if (eintrag.fehler !== undefined || !eintrag.werkbank) continue;
    const p = liesOderNull(zugang, eintrag.slug);
    const e = p ? maschineVon(p, 1) : null;
    if (p && e) quellen.push({ art: 'modul', slug: eintrag.slug, typ: e.m.typ, name: p.name, muster: musterMit(e.spuren) });
  }
  return { quellen };
}

// the source of a request: its machine, the tracks and the name the group gets
function quelleLesen(zugang: ProjZugang, q: unknown): { maschine: Maschine; spuren: Spur[]; name: string; platz?: Platz } {
  if (!istObjekt(q)) return ungueltig('quelle: {art: "live", platz} or {art: "modul", slug} expected');
  if (q.art === 'live') {
    nurFelder(q, ['art', 'platz']);
    const platz = q.platz;
    if (!isPlaceNumber(platz)) return ungueltig(`quelle.${PLACE_EXPECTED}`);
    const p = liesOderNull(zugang, LIVE_SLUG);
    const e = p?.live ? maschineVon(p, platz) : null;
    if (!e) throw new ProjFehler(409, 'maschine_fehlt', { platz, text: `place ${platz} holds no machine` });
    // a knob turned only live is not in the project: it becomes the device value of the copy, so the arranged track starts as the machine sounds
    const spuren = e.spuren.map((s) => {
      const live = zugang.liveWerte?.(s) ?? {};
      const g = s.geraet as { parameter?: Record<string, number> } | undefined;
      if (!g || Object.keys(live).length === 0) return s;
      return { ...s, geraet: { ...g, parameter: { ...(g.parameter ?? {}), ...live } } } as Spur;
    });
    return { maschine: e.m, spuren, name: `Live ${pultPlaceIds[platz - 1]}`, platz };
  }
  if (q.art === 'modul') {
    nurFelder(q, ['art', 'slug']);
    if (typeof q.slug !== 'string' || q.slug === '') return ungueltig('quelle.slug: the slug of a workbench module expected');
    const p = zugang.liesProjekt(q.slug);
    const e = p.werkbank && !p.live ? maschineVon(p, 1) : null;
    if (!e) throw new ProjFehler(409, 'maschine_fehlt', { text: `the project ${q.slug} holds no machine` });
    return { maschine: e.m, spuren: e.spuren, name: p.name, };
  }
  return ungueltig('quelle.art: "live" or "modul" expected');
}

export async function maschineArrangementSchreiben(zugang: ProjZugang, d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['rev', 'quelle', 'kette', 'lauf', 'ab_beat', 'gruppe_id']);
  if (typeof d.rev !== 'number' || !Number.isInteger(d.rev)) ungueltig('rev: the revision of the project expected');
  if ((d.kette === undefined) === (d.lauf === undefined)) ungueltig('exactly one of kette and lauf expected');
  if (d.kette !== undefined && !Array.isArray(d.kette)) ungueltig('kette: a list of 1 to 64 pattern numbers expected');
  if (d.lauf !== undefined && (typeof d.lauf !== 'number' || !Number.isInteger(d.lauf) || d.lauf < 1))
    ungueltig('lauf: the number of a run of GET /maschine/verlauf expected');
  if (d.gruppe_id !== undefined && (typeof d.gruppe_id !== 'string' || d.gruppe_id === '')) ungueltig('gruppe_id: a group ID expected');
  const o = zugang.offen();
  if (!o) throw new ProjFehler(409, 'kein_projekt');
  if (o.projekt.live) throw new ProjFehler(409, 'kein_produktionsprojekt');
  const q = quelleLesen(zugang, d.quelle);
  let abschnitte: Abschnitt[];
  try {
    if (d.kette !== undefined) abschnitte = ketteZuAbschnitten(q.maschine, q.spuren, d.kette as number[]);
    else {
      if (q.platz === undefined) return ungueltig('lauf: a run exists only for a machine of the live container');
      const l = verlaufDatei(zugang).plaetze[String(q.platz)]?.[(d.lauf as number) - 1];
      if (!l) throw new ProjFehler(409, 'verlauf_leer', { platz: q.platz, lauf: d.lauf });
      abschnitte = laufZuAbschnitten(l, (muster) => masterBeats(q.maschine, q.spuren.map((s) => s.mzellen?.[muster - 1] ?? null)));
      if (abschnitte.length === 0) throw new ProjFehler(409, 'verlauf_leer', { platz: q.platz, lauf: d.lauf });
    }
    const r = maschineZuArrangement(o.projekt, { maschine: q.maschine, spuren: q.spuren, name: q.name }, abschnitte,
      { ab_beat: d.ab_beat as number | undefined, gruppe_id: d.gruppe_id as string | undefined,
        rastend: (i) => {
          const g = q.spuren[i]?.geraet as { name?: string; graph?: string } | undefined;
          return g?.name === 'bk' && g.graph ? new Set(rastend(g.graph) ?? Array.from({ length: 64 }, (_, k) => k)) : new Set<number>();
        } });
    const a = await zugang.aendern({ rev: d.rev, label: 'Machine to arrangement', befehle: r.befehle }, quelle);
    if (a.code !== 200) return a;
    const j = a.j as { rev: number; projekt: Projekt; kern?: Record<string, unknown> };
    return { code: 200, j: { rev: j.rev, projekt: j.projekt, bericht: r.bericht, ...(j.kern ? { kern: j.kern } : {}) } };
  } catch (e) {
    // an unusable argument is 400, an empty result (nothing sounds) is 409; the command checks (zu_viele_bk, zu_gross, ...) keep their own codes
    if (e instanceof MaschinenFehler) throw new ProjFehler(e.grund === 'argument_ungueltig' ? 400 : 409, e.grund, { detail: e.text });
    throw e;
  }
}

// ?antwort=kurz (the tool `maschine`, aktion arrangement): what changed instead of the whole project (80 to 280 KB). The report plus, per track of the
// report, its id, nr and clip ids (at most KURZ_CLIP_IDS listed, the count is always given), the id of the group, the revision and the core's receipt.
// The page asks without the query and keeps getting the project.
export const KURZ_CLIP_IDS = 24;
export function kurzeArrangementAntwort(r: Antwort): Antwort {
  if (r.code !== 200) return r;
  const j = r.j as { rev: number; projekt: Projekt; bericht: { gruppe_name: string; spuren: { name: string }[] }; kern?: Record<string, unknown> };
  const namen = new Set(j.bericht.spuren.map((s) => s.name));
  const gruppe = j.projekt.gruppen?.find((g) => g.name === j.bericht.gruppe_name);
  const spuren = j.projekt.spuren.filter((s) => namen.has(s.name) && (gruppe === undefined || s.ausgang?.id === gruppe.id)).map((s) => ({
    id: s.id, nr: s.nr, name: s.name, clips_zahl: s.clips.length, clip_ids: s.clips.slice(0, KURZ_CLIP_IDS).map((c) => c.id),
    ...(s.clips.length > KURZ_CLIP_IDS ? { clip_ids_gekuerzt: true } : {}) }));
  return { code: 200, j: { rev: j.rev, ...(gruppe ? { gruppe_id: gruppe.id } : {}), spuren, bericht: j.bericht, ...(j.kern ? { kern: j.kern } : {}),
    voll: 'pass voll: true to get the whole project in the answer; proj_lage reads it later' } };
}

export interface MaschinenArrangementRouten {
  zugang: ProjZugang;
  lies(pfad: string, f: (url: URL) => Antwort): Route;
  schreib(pfad: string, f: (d: Record<string, unknown>, quelle: Quelle) => Promise<Antwort>, kurz?: ((r: Antwort) => Antwort) | null): Route;
}
export function maschineArrangementRouten(o: MaschinenArrangementRouten): Route[] {
  return [
    o.lies('/proj/maschinen', () => ({ code: 200, j: maschinenQuellen(o.zugang) })),
    o.schreib('/proj/maschine_arrangement', (d, quelle) => maschineArrangementSchreiben(o.zugang, d, quelle), kurzeArrangementAntwort),
  ];
}
