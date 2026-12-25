// Live module store (plan live-module task 3, minimal; the library of task 10 builds on it): every module is saved as
// <base>/<id>/modul.json (the subtree of the module group, its origin, relative audio paths) plus copies of its audio files in <id>/audio/<sha256>.<ext>.
// The base is $CYPHERDJ_MODULE or ~/.config/cypherdj/module; tests pass their own. The id is given ONCE at export (neueModulId, stored as modul.id) and
// stays with the module: saving it again overwrites its own modul.json and copies only missing audio, while exporting the same loop again (or the same
// loop into A and B) is a new module with its own folder. The folder is named <name>-<4 hex of the id> (modulOrdnerName); the id inside modul.json
// stays the reference everywhere, and a folder named by the bare id (the old form) or renamed by hand is found again by that id
// (modulOrdner). A group without modul.id (no origin from the export) uses the content hash (modulId).
import { playerOfPlace } from '../../contract/pult.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { ablageOrdner } from '../paths.ts';
import { lesbarerName } from '../names.ts';
import path from 'node:path';
import { MAX_BK_SPUREN, MAX_GRUPPEN, MAX_KIT_GERAETE, MAX_MODULATOREN, MAX_SPUREN, istBlendZiel, istKettenZiel, modulatorenPruefung, neueId,
  notenNummer, notenZaehler, ersterFreierPlatz } from './model.ts';
import type { Gruppe, Herkunft, ModulHerkunft, Modulator, Projekt, Spur } from './model.ts';
import type { PlaceNumber } from './model_types.ts';
import { slotPlatz, type Slot } from './live.ts';
import { schreibeAtomar } from '../atomar.ts';

export const MODUL_FORMAT = 1;

export function modulBasis(): string {
  return ablageOrdner('module');
}

// Folder name of a module (vectors: docs/interfaces/modul_ordner_namen.json; djk-umzug modulnamen applies the same rule): the readable title,
// '-a'/'-b' for a live slot, then the first 4 characters of the id (8 when the short name belongs to another module, see waehleOrdnerName)
export function modulOrdnerName(titel: string, slot: 'A' | 'B' | undefined, id: string, lang = false): string {
  return `${lesbarerName(titel) || 'modul'}${slot ? `-${slot.toLowerCase()}` : ''}-${id.slice(0, lang ? 8 : 4)}`;
}

const MODUL_ID_FORM = /^[0-9a-f]{16}$/;
const idAus = (ordner: string): string | null => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, 'modul.json'), 'utf8')) as { id?: unknown };
    return typeof j.id === 'string' && MODUL_ID_FORM.test(j.id) ? j.id : null;
  } catch { return null; }
};
const istOrdner = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// id -> folder name per base, rebuilt by reading every */modul.json when a lookup misses (a folder renamed by hand, or saved by another process)
const ordnerKarte = new Map<string, Map<string, string>>();
function baueKarte(basis: string): Map<string, string> {
  const k = new Map<string, string>();
  let namen: string[] = [];
  try { namen = fs.readdirSync(basis); } catch { /* no base yet */ }
  for (const n of namen.sort()) {
    const id = idAus(path.join(basis, n));
    if (id !== null && !k.has(id)) k.set(id, n);
  }
  ordnerKarte.set(basis, k);
  return k;
}

// The absolute folder of a module, or null: <basis>/<id> when it exists (old form), else the folder whose modul.json holds the id
export function modulOrdner(id: string, basis: string = modulBasis()): string | null {
  if (!MODUL_ID_FORM.test(id)) return null;
  const alt = path.join(basis, id);
  if (istOrdner(alt)) return alt;
  const bekannt = ordnerKarte.get(basis)?.get(id);
  if (bekannt !== undefined && idAus(path.join(basis, bekannt)) === id) return path.join(basis, bekannt);
  const n = baueKarte(basis).get(id);
  return n === undefined ? null : path.join(basis, n);
}

// A new folder: the short name, or the 8-character one when a folder of that name holds another module
function neuerOrdner(basis: string, titel: string, slot: 'A' | 'B' | undefined, id: string): string {
  for (const lang of [false, true]) {
    const ziel = path.join(basis, modulOrdnerName(titel, slot, id, lang));
    const fremd = idAus(ziel);
    if (!fs.existsSync(ziel) || fremd === null || fremd === id) return ziel;
  }
  return path.join(basis, id);                                               // both names taken: the old form cannot collide
}

// One id per export: the content hash mixed with the export time and a counter, so the same loop exported twice never shares a folder
export function neueModulId(m: NonNullable<Gruppe['modul']>, zaehler: number, jetzt: Date = new Date()): string {
  const roh = `${modulId(m)}|${jetzt.toISOString()}|${zaehler}|${crypto.randomBytes(4).toString('hex')}`;
  return crypto.createHash('sha256').update(roh).digest('hex').slice(0, 16);
}

export function modulId(m: NonNullable<Gruppe['modul']>): string {
  const roh = [m.quelle_sha256, m.fassung, m.von_beat, m.laenge_beats].join('|');
  return crypto.createHash('sha256').update(roh).digest('hex').slice(0, 16);
}

// The group tree of a module: the top group and all groups below it (parents before children), the tracks that feed any of them
export function modulBaum(p: Projekt, gruppeId: string): { gruppen: Gruppe[]; spuren: Spur[] } {
  const top = p.gruppen.find((g) => g.id === gruppeId);
  if (!top) throw new Error(`group ${gruppeId} does not exist`);
  const gruppen: Gruppe[] = [top];
  for (let i = 0; i < gruppen.length; i++) for (const g of p.gruppen) if (g.ausgang?.id === gruppen[i].id) gruppen.push(g);
  const ids = new Set(gruppen.map((g) => g.id));
  return { gruppen, spuren: p.spuren.filter((s) => s.ausgang !== undefined && ids.has(s.ausgang.id)) };
}

/** The source a stored follower has when it listened to a track outside its module: it is no track id, so the follower comes back switched off. */
const QUELLE_AUSSEN = 'outside';
/** The modulators of the project that move a group or track of the module, with those targets only. */
function modulModulatoren(p: Projekt, b: { gruppen: Gruppe[]; spuren: Spur[] }): Modulator[] {
  const drin = new Set([...b.gruppen, ...b.spuren].map((x) => x.id));
  return structuredClone(p.modulatoren ?? []).flatMap((m): Modulator[] => {
    const ziele = m.ziele.filter((z) => drin.has(z.strang_id));
    if (ziele.length === 0) return [];
    return [{ ...m, ziele, ...(m.art === 'folger' && !drin.has(m.quelle!) ? { an: false as const, quelle: QUELLE_AUSSEN } : {}) }];
  });
}
/** What placing a module could not take over: whole modulators (`ohne_platz` of them for lack of room) and single targets of the others. */
export interface Weggelassen { modulatoren_weggelassen?: number; modulatoren_ohne_platz?: number; modulator_ziele_weggelassen?: number }
/** The modulators of a module file join the project with new ids, numbers and strips (`neu`: id in the file -> id in the project). A target the
 * project cannot take is left out on its own, a modulator without a target left or without a free slot as a whole: the module is placed anyway. */
function setzeModulatoren(p: Projekt, liste: Modulator[], neu: Map<string, string>): Weggelassen {
  let weg = 0, ohnePlatz = 0, ziele = 0;
  for (const m0 of liste) {
    const da = p.modulatoren ?? [];
    const nr = Array.from({ length: MAX_MODULATOREN }, (_, i) => i + 1).find((n) => !da.some((x) => x.nr === n));
    if (nr === undefined) { weg++; ohnePlatz++; continue; }
    const m: Modulator = { ...structuredClone(m0), nr, ziele: [] };
    if (m.quelle !== undefined) m.quelle = neu.get(m.quelle) ?? m.quelle;
    let voll = false;
    for (const z of m0.ziele) {
      if (!neu.has(z.strang_id)) continue;
      const mit = [...m.ziele, { ...z, strang_id: neu.get(z.strang_id)! }];
      const f = modulatorenPruefung([...da, { ...m, id: `${m.id}-neu`, ziele: mit }], p);
      if (!f) m.ziele = mit; else voll ||= f.grund === 'zu_gross';
    }
    if (!m.ziele.length) { weg++; if (voll) ohnePlatz++; continue; }
    ziele += m0.ziele.length - m.ziele.length;
    p.modulatoren = [...da, { ...m, id: neueId(p, 'mod') }];
  }
  return { ...(weg ? { modulatoren_weggelassen: weg } : {}), ...(ohnePlatz ? { modulatoren_ohne_platz: ohnePlatz } : {}),
    ...(ziele ? { modulator_ziele_weggelassen: ziele } : {}) };
}

export interface AblageOptionen { basis?: string; jetzt?: () => Date }

const minimaleHerkunft = (name: string, jetzt?: () => Date): Pick<ModulHerkunft, 'titel' | 'datum'> =>
  ({ titel: name, datum: (jetzt?.() ?? new Date()).toISOString().slice(0, 10) });
const inhaltsId = (b: { gruppen: Gruppe[]; spuren: Spur[] }): string =>
  crypto.createHash('sha256').update(JSON.stringify([b.gruppen, b.spuren])).digest('hex').slice(0, 16);

export function speichereModul(projekt: Projekt, gruppeId: string, o: AblageOptionen = {}): { id: string; pfad: string } {
  const baum = modulBaum(projekt, gruppeId);
  const top0 = baum.gruppen[0];
  if (top0.ausgang !== undefined) throw new Error(`group ${gruppeId} is no top group`);
  // task 10: any top group can be saved; without a module origin the origin is minimal (title = group name, date) and the id comes from the content
  const modul = top0.modul ?? minimaleHerkunft(top0.name, o.jetzt);
  const id = top0.modul ? (top0.modul.id ?? modulId(top0.modul)) : inhaltsId(baum);
  const basis = o.basis ?? modulBasis();
  const ordner = modulOrdner(id, basis) ?? neuerOrdner(basis, modul.titel, undefined, id);
  const audio = path.join(ordner, 'audio');
  fs.mkdirSync(audio, { recursive: true });
  const kopiert: { sha256: string; datei: string }[] = [], fehlt: string[] = [];
  const spuren = structuredClone(baum.spuren);
  for (const s of spuren) for (const c of s.clips) {
    if (c.art !== 'audio') continue;
    const sha = c.quelle.sha256, quelle = c.quelle.pfad_hinweis;
    const datei = `audio/${sha}${path.extname(quelle) || '.wav'}`;
    const ziel = path.join(ordner, datei);
    if (!fs.existsSync(ziel)) {
      if (!fs.existsSync(quelle)) { if (!fehlt.includes(sha)) fehlt.push(sha); continue; }
      const tmp = `${ziel}.tmp-${process.pid}`;
      fs.copyFileSync(quelle, tmp);
      fs.renameSync(tmp, ziel);
    }
    if (!kopiert.some((k) => k.sha256 === sha)) kopiert.push({ sha256: sha, datei });
    c.quelle.pfad_hinweis = datei;                                              // relative to the module folder
  }
  const modulatoren = modulModulatoren(projekt, baum);
  const inhalt = { format: MODUL_FORMAT, id, gespeichert: new Date().toISOString(), herkunft: modul,
    gruppen: structuredClone(baum.gruppen), spuren, ...(modulatoren.length ? { modulatoren } : {}), audio: kopiert,
    ...(fehlt.length ? { audio_fehlt: fehlt } : {}) };
  const pfad = path.join(ordner, 'modul.json');
  schreibeAtomar(pfad, JSON.stringify(inhalt, null, 2), { endung: 'tmp', schema: 'endung-pid', mkdir: false });
  if (!ordnerKarte.has(basis)) baueKarte(basis); else ordnerKarte.get(basis)!.set(id, path.basename(ordner));
  return { id, pfad };
}

// --- Library (plan live-module task 10): list, search by origin, read, place -------------------------------------------------------------------
export interface ModulEintrag {
  id: string; titel: string; kuenstler: string; tonart: string; datum: string; set: string; bpm: number | null; laenge_beats: number | null;
  quelle_sha256: string | null; slot: 'A' | 'B' | null; gespeichert: string; stems: boolean; stem_namen: string[]; audio_fehlt: boolean; spuren: number;
}
export interface ModulDateiInhalt {
  format: number; id: string; gespeichert: string; slot?: 'A' | 'B'; herkunft: Partial<ModulHerkunft>; gruppen: Gruppe[]; spuren: Spur[];
  audio: { sha256: string; datei: string }[]; audio_fehlt?: string[]; modulatoren?: Modulator[];
}
const ID_FORM = MODUL_ID_FORM;

function leseModulDatei(ordner: string): ModulDateiInhalt | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ordner, 'modul.json'), 'utf8')) as ModulDateiInhalt;
    return j.format === MODUL_FORMAT && Array.isArray(j.gruppen) && Array.isArray(j.spuren) && j.gruppen.length > 0 ? j : null;
  } catch { return null; }
}
export function liesModul(id: string, basis = modulBasis()): ModulDateiInhalt | null {
  const ordner = modulOrdner(id, basis);
  return ordner === null ? null : leseModulDatei(ordner);
}
// The stems a module really has: the groups directly under the top group that own a track (the way loopdeck_load.ts finds `{modul, stem}`)
const stemNamen = (j: ModulDateiInhalt): string[] => {
  const top = j.gruppen[0];
  return j.gruppen.filter((g) => g.ausgang?.id === top.id && j.spuren.some((s) => s.ausgang?.id === g.id)).map((g) => g.name);
};
const eintragVon = (j: ModulDateiInhalt): ModulEintrag => {
  const h = j.herkunft ?? {};
  return { id: j.id, titel: h.titel ?? j.gruppen[0].name, kuenstler: h.kuenstler ?? '', tonart: h.tonart ?? '', datum: h.datum ?? '', set: h.set ?? '',
    bpm: h.bpm ?? null, laenge_beats: h.laenge_beats ?? null, quelle_sha256: h.quelle_sha256 ?? null, slot: j.slot ?? null, gespeichert: j.gespeichert,
    stems: j.gruppen.length > 1, stem_namen: stemNamen(j), audio_fehlt: (j.audio_fehlt?.length ?? 0) > 0, spuren: j.spuren.length };
};
// Newest first. `q`: every word must occur (case-insensitive) in the source title (a group saved without origin: its name), artist, set, date
// or key; `sha`: the source track.
export function listeModule(o: { basis?: string; q?: string; sha?: string } = {}): ModulEintrag[] {
  const basis = o.basis ?? modulBasis();
  let namen: string[] = [];
  try { namen = fs.readdirSync(basis); } catch { return []; }
  const woerter = (o.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const aus: ModulEintrag[] = [];
  for (const n of namen) {
    const j = leseModulDatei(path.join(basis, n));
    if (!j || typeof j.id !== 'string' || !ID_FORM.test(j.id)) continue;
    const e = eintragVon(j);
    if (o.sha && e.quelle_sha256 !== o.sha) continue;
    const heu = [e.titel, e.kuenstler, e.set, e.datum, e.tonart].join('\n').toLowerCase();
    if (woerter.every((w) => heu.includes(w))) aus.push(e);
  }
  return aus.sort((a, b) => (a.gespeichert < b.gespeichert ? 1 : a.gespeichert > b.gespeichert ? -1 : a.id < b.id ? -1 : 1));
}

export class EinsetzFehler extends Error {
  readonly code: number; readonly fehler: string; readonly extra: Record<string, unknown>;
  constructor(code: number, fehler: string, extra: Record<string, unknown> = {}) { super(fehler); this.code = code; this.fehler = fehler; this.extra = extra; }
}
export interface EinsetzOptionen {
  modulOrdner: string;          // the module's folder (modulOrdner(id, basis))
  audioZiel: string;            // folder in the target project the audio copies go to
  quelle: Herkunft;
  slot?: Slot;                  // live project only: wanted place (container letter), else the first free one (3, 4, 1, 2)
  jetzt?: () => Date;
}
// Places the module tree as a top group into a copy of `p0`: new ids and numbers for every group, track and clip, the audio copied into the project
// (a project backup then holds everything; the hint is an absolute path like the one of every other clip), a stored `modul.slot` dropped, and in the
// live container the module placed in the first free place (whose module fader is closed, as after an export). One project value = one undo step for the
// caller.
export function setzeModulEin(p0: Projekt, j: ModulDateiInhalt, o: EinsetzOptionen):
  { projekt: Projekt; gruppeId: string; audio_fehlt: string[] } & Weggelassen {
  const nicht = (text: string): EinsetzFehler => new EinsetzFehler(409, 'modul_nicht_einsetzbar', { text });
  // sends, inserts and racks hang on pools of the project (returns, stage slots) and are not carried; lanes only without chain targets (blend and plain)
  const traegt = (x: Gruppe | Spur): boolean => !!(x.sends?.length || x.inserts?.length || x.rack);
  const kette = (x: Gruppe | Spur): boolean => !!x.automation?.some((l) => istKettenZiel(l.ziel));
  for (const g of j.gruppen) if (traegt(g) || kette(g)) throw nicht(`group ${g.name} carries sends, inserts or chain automation`);
  for (const s of j.spuren) {
    if (s.art === 'instrument' && (s.geraet?.art !== 'intern')) throw nicht(`track ${s.name} plays a host or rack instrument`);
    if (traegt(s) || kette(s) || s.takes?.length || s.freeze) throw nicht(`track ${s.name} carries sends, inserts, chain automation, takes or a freeze`);
  }
  const p = structuredClone(p0);
  const bk = (x: Spur): boolean => x.geraet?.art === 'intern' && x.geraet.name === 'bk';
  const kit = (x: Spur): boolean => x.geraet?.art === 'intern' && x.geraet.name === 'kit';
  const zuViele = (zaehle: (x: Spur) => boolean, max: number): boolean => p.spuren.filter(zaehle).length + j.spuren.filter(zaehle).length > max;
  if (p.spuren.length + j.spuren.length > MAX_SPUREN || p.gruppen.length + j.gruppen.length > MAX_GRUPPEN
    || zuViele(bk, MAX_BK_SPUREN) || zuViele(kit, MAX_KIT_GERAETE)) {
    throw new EinsetzFehler(409, 'routing_grenze', { text: `the module needs ${j.spuren.length} free tracks (${j.spuren.filter(bk).length} Cypher Modular) and `
      + `${j.gruppen.length} free groups` });
  }
  const top = j.gruppen[0];
  let ort: PlaceNumber | null = null;
  if (p.live) {
    // a wanted place that is taken refuses; else the module sits in the first free place (leer or track, scanning 3, 4, 1, 2)
    if (o.slot !== undefined) {
      const t = p.plaetze?.[slotPlatz(o.slot) - 1]?.typ;
      if (playerOfPlace(slotPlatz(o.slot)) === null && t !== 'loops') {
        throw new EinsetzFehler(409, 'platz_kein_player', { slot: o.slot, text: `place ${o.slot} has no player: a module there would be silent` });
      }
      if (t !== 'leer' && t !== 'track') throw new EinsetzFehler(409, 'slot_belegt', { slot: o.slot, text: `place ${o.slot} is taken` });
      ort = slotPlatz(o.slot);
    } else {
      ort = ersterFreierPlatz(p);
      if (ort === null) throw new EinsetzFehler(409, 'slot_belegt', { text: 'no free place for the module' });
    }
  }
  const frei = (liste: { nr: number }[], max: number): number => Array.from({ length: max }, (_, i) => i + 1).find((n) => !liste.some((x) => x.nr === n))!;
  const gruppenId = new Map<string, string>();
  // lane ids are project wide; the blend target names the group's own id, so it moves with it
  const neueLanen = (x: Gruppe | Spur, eigeneId: string | null): void => {
    for (const l of x.automation ?? []) {
      l.id = neueId(p, 'lane');
      if (eigeneId !== null && istBlendZiel(l.ziel)) l.ziel = `blend:${eigeneId}`;
    }
  };
  for (const g0 of j.gruppen) {
    const g = structuredClone(g0);
    g.id = neueId(p, 'gruppe'); g.nr = frei(p.gruppen, MAX_GRUPPEN);
    gruppenId.set(g0.id, g.id);
    neueLanen(g, g.id);
    if (g0 === top) delete g.ausgang;
    else {
      const ziel = g0.ausgang && gruppenId.get(g0.ausgang.id);
      if (!ziel) throw new EinsetzFehler(409, 'modul_nicht_einsetzbar', { text: `group ${g0.name} has no parent inside the module` });
      g.ausgang = { art: 'gruppe', id: ziel };
    }
    p.gruppen.push(g);
  }
  const neuTop = p.gruppen.find((g) => g.id === gruppenId.get(top.id))!;
  const fehlt: string[] = [];
  const kopiert = new Map<string, string>(), spurId = new Map<string, string>();
  let noteNaechste = 0;
  for (const s0 of j.spuren) {
    const s = structuredClone(s0);
    s.id = neueId(p, 'spur'); s.nr = frei(p.spuren, MAX_SPUREN); s.von = o.quelle;
    spurId.set(s0.id, s.id);
    delete s.aufnahme; delete s.gruppe;
    neueLanen(s, null);
    const ziel = s0.ausgang && gruppenId.get(s0.ausgang.id);
    if (!ziel) throw new EinsetzFehler(409, 'modul_nicht_einsetzbar', { text: `track ${s0.name} feeds no group of the module` });
    s.ausgang = { art: 'gruppe', id: ziel };
    for (const c of s.clips) {
      c.id = neueId(p, 'clip');
      // the copies keep their note ids (linked patterns share them): the counter has to stand behind them
      if (c.art === 'midi') for (const n of c.noten) noteNaechste = Math.max(noteNaechste, (notenNummer(n.id) ?? 0) + 1);
      if (c.art !== 'audio') continue;
      c.dekodiert = 'nein';
      const sha = c.quelle.sha256;
      if (!kopiert.has(sha)) {
        const rel = c.quelle.pfad_hinweis, aus = path.join(o.modulOrdner, rel), nach = path.join(o.audioZiel, `modul-${sha}${path.extname(rel) || '.wav'}`);
        if (!fs.existsSync(nach)) {
          if (fs.existsSync(aus)) {
            fs.mkdirSync(o.audioZiel, { recursive: true });
            fs.copyFileSync(aus, `${nach}.tmp-${process.pid}`); fs.renameSync(`${nach}.tmp-${process.pid}`, nach);
          } else if (!fehlt.includes(sha)) fehlt.push(sha);
        }
        kopiert.set(sha, nach);
      }
      c.quelle.pfad_hinweis = kopiert.get(sha)!;
    }
    p.spuren.push(s);
  }
  if (noteNaechste > notenZaehler(p)) p.naechste_noten_id = noteNaechste;
  const weg = setzeModulatoren(p, j.modulatoren ?? [], new Map([...gruppenId, ...spurId]));
  const jetzt = o.jetzt?.() ?? new Date();
  if (p.live) {
    const alt = top.modul ?? { quelle_sha256: '0'.repeat(64), titel: top.name, fassung: '0', basis_bpm: p0.tempo_bpm, von_beat: 0,
      laenge_beats: 64, bpm: p0.tempo_bpm, datum: jetzt.toISOString().slice(0, 10) };
    const { slot: _alt, ...ohneSlot } = structuredClone(alt) as typeof alt & { slot?: string };   // a stored module file may still carry the old slot
    neuTop.modul = ohneSlot;
    neuTop.fader_db = 0;                                                     // the channel of the place is the only gain (DJ view places, decision 9)
    p.plaetze![ort! - 1] = { typ: 'stems', gruppe: neuTop.id };
  } else if (neuTop.modul) delete (neuTop.modul as { slot?: string }).slot;
  // an inserted module is a new module: its own store id (the one of the file stays with the file)
  if (neuTop.modul) neuTop.modul.id = neueModulId(neuTop.modul, p.gruppen.length, jetzt);
  return { projekt: p, gruppeId: neuTop.id, audio_fehlt: fehlt, ...weg };
}
