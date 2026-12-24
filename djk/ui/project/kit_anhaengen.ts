// Append sounds to a running kit (rack plan W4-A): `an: <kit>` of POST /kits/aus_ordner, /kits/aus_dateien and /kits/import. The sounds go onto the free
// notes of the kit (36 up to 127, then 0 up to 35; a note another sound covers with a key range is not free), the kit is edited in place like every rack
// edit: a version a saved project names is frozen first (kit_rendition.ts), the whole append is ONE step of the undo stack (kit_history.ts, POST
// /rack/rueckgaengig), the generator reloads the kit when kit.json changes. What does not fit is listed (`uebrig`); nothing fits = 409 `kit_voll`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { erlaubteWurzeln } from '../importe.ts';
import { KIT_NAME } from './model.ts';
import { KIT_MAX_BYTES, KitFehler, braucheFreienPlatz, kitsOrdnerVon, type VerwaltungsOpt } from './kit_storage.ts';
import { brauchtKeineFassung, friereEin } from './kit_rendition.ts';
import { merkeSchritt, verwirfLetzten } from './kit_history.ts';
import { inReihe } from './kit_reihe.ts';
import { kitSchreibGrund } from '../sampler/bk_schutz.ts';
import { GRUPPE_NOTEN_MAX, freieNotenReihe, klangDaten, varianteVon } from '../sampler/kit.ts';
import {
  bankenVon, dekodiereListe, kandidatenAusDateien, ladeKandidaten, normierDb, normiere, pruefeNamen, pruefeOrdnerQuelle, sammleOrdner, standardDekodierer,
  type AusOrdnerOpt, type Geladen, type Kandidat,
} from '../sampler/kit_ordner.ts';
import { liesRohKit, type RohKlang, type RohKit } from '../areas/rack/part.ts';

export type AnhangOpt = VerwaltungsOpt & Pick<AusOrdnerOpt, 'erlaubt' | 'dekodiere'>;
export type AnhangErgebnis = {
  name: string; pads: number; angehaengt: number; noten: number[]; uebrig: string[]; fassung: string | null; gain_db?: number[]; begrenzt?: string[];
};

/** The notes of the kit that no new sound may take: the notes of its sounds and every note inside a key range (`tasten`) of one of them. */
function belegteNoten(klaenge: RohKlang[]): Set<number> {
  const b = new Set<number>();
  for (const k of klaenge) {
    b.add(k.note);
    const t = k.tasten;
    if (Array.isArray(t) && t.length === 2 && typeof t[0] === 'number' && typeof t[1] === 'number') {
      for (let n = Math.max(0, t[0]); n <= Math.min(127, t[1]); n++) b.add(n);
    }
  }
  return b;
}

type Plan = { kit: string; ordner: string; wurzel: string; frei: number[]; bytesFrei: number };

/** What the kit can still take: its folder (a plain global kit, not frozen, not a composite), the free notes and the free bytes. 409 `kit_voll` without a
 *  free note or byte; 404 `kit_unbekannt`. */
function plane(kit: unknown, o: AnhangOpt): Plan {
  if (typeof kit !== 'string' || !KIT_NAME.test(kit)) throw new KitFehler(400, 'kit_name_ungueltig');
  if (o.quelle === 'projekt') throw new KitFehler(400, 'argument_ungueltig', 'an: only a kit of the global kit folder can be appended to');
  const wurzel = kitsOrdnerVon(o), ordner = path.join(wurzel, kit);
  { const g = kitSchreibGrund(wurzel); if (g !== null) throw new KitFehler(409, 'kit_ordner_fehlt', g); }
  const j = liesRohKit(ordner);
  if (j === null) throw new KitFehler(404, 'kit_unbekannt');
  brauchtKeineFassung(ordner, kit);
  const frei = freieNotenReihe(belegteNoten(j.klaenge));
  const bytesFrei = KIT_MAX_BYTES - j.klaenge.reduce((s, k) => s + k.frames * 8, 0);
  if (frei.length === 0) throw new KitFehler(409, 'kit_voll', `kit ${kit} holds 128 sounds; there is no free pad for a new sound`);
  if (bytesFrei <= 0) throw new KitFehler(409, 'kit_voll', `kit ${kit} holds 256 MiB of sound already`);
  return { kit, ordner, wurzel, frei, bytesFrei };
}
const kopfGleich = (a: string, b: string): boolean => a.split(':')[0] === b.split(':')[0];

/** The `gruppen` of a kit that has an explicit list after `neu` joined: a group that holds the bank grows (rr and zufall groups up to 32 notes, a
 *  `schichten` group never, it has one threshold per note); a bank with two or more loose variants gets a group of its own. Without a `gruppen` list nothing
 *  is written (the core's implicit round-robin group per bank applies), an empty list is the owner's opt-out and stays empty. */
function wachseGruppen(j: RohKit, neu: RohKlang[]): unknown[] | null {
  const alt = j.gruppen;
  if (!Array.isArray(alt) || alt.length === 0) return null;
  const gruppen = (alt as { art?: string; noten?: number[]; schwellen?: number[] }[]).map((g) => ({ ...g, noten: [...(g.noten ?? [])] }));
  const nameVon = new Map(j.klaenge.map((k) => [k.note, k.name]));
  const bankVon = (n: string): string => n.split(':')[0];
  const banken = new Set(neu.map((k) => bankVon(k.name)));
  for (const b of banken) {
    const lose = neu.filter((k) => bankVon(k.name) === b).map((k) => k.note);
    const eigene = gruppen.find((g) => g.art !== 'schichten' && g.noten.some((n) => kopfGleich(nameVon.get(n) ?? '', b)));
    if (eigene) {
      for (const n of lose) if (eigene.noten.length < GRUPPE_NOTEN_MAX && !gruppen.some((g) => g.noten.includes(n))) eigene.noten.push(n);
      continue;
    }
    const inGruppe = new Set(gruppen.flatMap((g) => g.noten));
    const alle = [...j.klaenge, ...neu].filter((k) => bankVon(k.name) === b && !inGruppe.has(k.note));
    if (alle.length >= 2) {
      alle.sort((x, y) => varianteVon(x.name) - varianteVon(y.name) || x.note - y.note);
      gruppen.push({ art: 'rr', noten: alle.slice(0, GRUPPE_NOTEN_MAX).map((k) => k.note) });
    }
  }
  return gruppen;
}

/** Writes `geladen` (with their `banken`) onto the free notes of the kit as one undo step. The kit is read again here, so a change since `plane` is seen. */
const schreibeAnhang = (p: Plan, geladen: Geladen[], banken: string[], quelle: string,
  o: AnhangOpt): Promise<{ noten: number[]; pads: number; fassung: string | null }> => inReihe(p.ordner, () => haengeImKit(p, geladen, banken, quelle, o));

async function haengeImKit(p: Plan, geladen: Geladen[], banken: string[], quelle: string,
  o: AnhangOpt): Promise<{ noten: number[]; pads: number; fassung: string | null }> {
  const jDatei = path.join(p.ordner, 'kit.json');
  const text = fs.readFileSync(jDatei, 'utf8');
  const j = JSON.parse(text) as RohKit;
  const noten = freieNotenReihe(belegteNoten(j.klaenge), geladen.length);
  if (noten.length < geladen.length) throw new KitFehler(409, 'kit_voll', `kit ${p.kit} has no free pad any more`);
  const bytes = geladen.reduce((s, g) => s + g.frames * 8, 0);
  if (j.klaenge.reduce((s, k) => s + k.frames * 8, 0) + bytes > KIT_MAX_BYTES) {
    throw new KitFehler(409, 'kit_voll', `kit ${p.kit} would hold more than 256 MiB`);
  }
  braucheFreienPlatz(p.wurzel, bytes);
  // names: `<bank>:<smallest free number>`, counted on within the batch
  const belegt = new Set(j.klaenge.map((k) => k.name));
  const neu: RohKlang[] = geladen.map((g, i) => {
    let n = 0;
    while (belegt.has(`${banken[i]}:${n}`)) n++;
    const name = `${banken[i]}:${n}`;
    belegt.add(name);
    return { note: noten[i], name, datei: `${noten[i]}-e${crypto.randomBytes(3).toString('hex')}.f32`, frames: g.frames, quelle: `${quelle}/${i + 1}` };
  });
  const fassung = await friereEin(p.kit, { ordner: p.ordner, wurzel: p.wurzel }, o);
  merkeSchritt(p.ordner, []);
  const geschrieben: string[] = [];
  let fertig = false;
  try {
    for (const [i, k] of neu.entries()) {
      const tmp = path.join(p.ordner, `.${k.datei}.tmp`);
      try {
        await fs.promises.writeFile(tmp, klangDaten(geladen[i].daten, 0, geladen[i].frames));
        fs.renameSync(tmp, path.join(p.ordner, k.datei));
      } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      geschrieben.push(k.datei);
    }
    const gruppen = wachseGruppen(j, neu);
    j.klaenge = [...j.klaenge, ...neu].sort((x, y) => x.note - y.note);
    if (gruppen !== null) j.gruppen = gruppen;
    // the layout of the file stays (compact or indented, final newline) so that an undone append is byte-equal to the original
    const roh = JSON.stringify(j, null, text.includes('\n') ? 1 : undefined) + (text.endsWith('\n') ? '\n' : '');
    schreibeAtomar(jDatei, roh, { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
    fertig = true;
  } catch (e) {
    for (const d of geschrieben) fs.rmSync(path.join(p.ordner, d), { force: true });
    if (!fertig) verwirfLetzten(p.ordner);
    throw e;
  }
  return { noten, pads: j.klaenge.length, fassung };
}

type QuelleArgs = { an: unknown; normieren_db?: unknown; namen?: unknown };

/** The shared tail: `kandidaten` (sorted, at most what the kit takes are decoded) onto the kit. */
async function haengeKandidatenAn(a: QuelleArgs, kandidaten: Kandidat[], vorUebrig: string[], quelle: string, streng: boolean, p: Plan,
  namen: ReturnType<typeof pruefeNamen>,
  o: AnhangOpt): Promise<AnhangErgebnis> {
  const db = normierDb(a.normieren_db);
  const uebrig = [...vorUebrig];
  let geladen: Geladen[];
  if (streng) {   // a list of files: each one is asked for by name, so a bad file is an error, and the files beyond the free notes are listed, not read
    const nimm = kandidaten.slice(0, p.frei.length);
    geladen = await dekodiereListe(nimm, o.dekodiere ?? standardDekodierer(), p.bytesFrei,
      () => new KitFehler(409, 'kit_voll', `kit ${p.kit} would hold more than 256 MiB`));
    uebrig.push(...kandidaten.slice(p.frei.length).map((k) => k.name));
  } else {
    const r = await ladeKandidaten(kandidaten, { max: p.frei.length, bytes: p.bytesFrei, ...(o.dekodiere ? { dekodiere: o.dekodiere } : {}) });
    geladen = r.geladen; uebrig.push(...r.uebrig);
  }
  if (geladen.length === 0) throw new KitFehler(400, 'ordner_leer');
  const banken = namen === undefined || namen === 'dateiname' ? bankenVon(geladen, namen) : namen.slice(0, geladen.length);
  const norm = db === undefined ? null : normiere(geladen, db);
  const w = await schreibeAnhang(p, geladen, banken, quelle, o);
  return { name: p.kit, pads: w.pads, angehaengt: geladen.length, noten: w.noten, uebrig, fassung: w.fassung,
    ...(norm ? { gain_db: norm.gain_db, begrenzt: norm.begrenzt.map((j) => geladen[j].name) } : {}) };
}

/** Appends the audio files of a folder (`rekursiv`: and its sub folders) to the kit `an`. */
export async function haengeOrdnerAn(a: QuelleArgs & { pfad: unknown; rekursiv?: unknown }, o: AnhangOpt): Promise<AnhangErgebnis> {
  const namen = pruefeNamen(a.namen, null);
  if (a.rekursiv !== undefined && a.rekursiv !== null && typeof a.rekursiv !== 'boolean') {
    throw new KitFehler(400, 'argument_ungueltig', 'rekursiv must be true or false');
  }
  const ordner = pruefeOrdnerQuelle(a.pfad, o);
  const p = plane(a.an, o);
  const { kandidaten, uebrig } = sammleOrdner(ordner, (o.erlaubt ?? erlaubteWurzeln)(), a.rekursiv === true);
  if (kandidaten.length === 0) throw new KitFehler(400, 'ordner_leer');
  return haengeKandidatenAn(a, kandidaten, uebrig, `ordner:${path.basename(ordner)}`, false, p, namen, o);
}

/** Appends an ordered list of files to the kit `an`: the files beyond the free notes are listed in `uebrig`, a file that cannot be used is an error. */
export async function haengeDateienAn(a: QuelleArgs & { dateien: unknown }, o: AnhangOpt): Promise<AnhangErgebnis> {
  const wurzeln = (o.erlaubt ?? erlaubteWurzeln)();
  const kandidaten = kandidatenAusDateien(a.dateien, wurzeln);
  const namen = pruefeNamen(a.namen, kandidaten.length);
  const p = plane(a.an, o);
  return haengeKandidatenAn(a, kandidaten, [], 'dateien', true, p, namen, o);
}
