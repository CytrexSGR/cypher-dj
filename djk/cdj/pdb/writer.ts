// export.pdb and exportExt.pdb from the neutral model (spec 4.1, plan "The PDB table sets"). Ids are assigned here, 1-based in order of first
// use over the tracks sorted by id, so equal input gives equal bytes. Pages follow the reference layout: table k opens with its index page
// at page 2k + 1, its first data page (or, for an empty table, its empty candidate) is page 2k + 2, further data pages come after page 2n,
// and the empty candidate of a filled table lies behind the last written page. // from reference, unverified at device
import { anlzDatei, artworkPfad } from '../names.ts';
import type { ListenBaum, TrackSatz } from '../model.ts';
import { SEITE, SeitenBauer } from './pages.ts';
import { Heap } from './lines.ts';
import {
  DATUM_FORM, SLOT_SCHRITT, TABELLEN, TABELLEN_EXT, TYP, albumZeile, artistZeile, artworkZeile, baumZeile, eintragZeile, konstanteZeilen, namensZeile,
  schluesselZeile, trackZeile, verlaufZeile,
  type TabellenInfo, type ZeilenSpez,
} from './tabellen.ts';

export interface SchreibOptionen {
  /** The sequence counter of the file header and of the data pages; the same value belongs in both files. Default 1. */
  sequenz?: number;
  /** `YYYY-MM-DD` for "date added", "analyze date" and the history row; default 1970-01-01 so that equal input gives equal bytes. */
  datum?: string;
}
const STANDARD_DATUM = '1970-01-01';

/** Dense 1-based ids by first use of a (trimmed, exact) name; the empty name has id 0. */
class Namen {
  readonly namen: string[] = [];
  private readonly nr = new Map<string, number>();
  id(name: string | null | undefined): number {
    const n = (name ?? '').trim();
    if (n === '') return 0;
    let id = this.nr.get(n);
    if (id === undefined) {
      this.namen.push(n);
      id = this.namen.length;
      this.nr.set(n, id);
    }
    return id;
  }
}

/** Camelot notation as the descriptor records it: `8A`, `12B`; anything else is no key (id 0). */
export function schluesselName(tonart: string | null | undefined): string | null {
  const m = /^\s*0?(\d{1,2})\s*([ABab])\s*$/.exec(tonart ?? '');
  if (m === null) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 12 ? `${n}${m[2].toUpperCase()}` : null;
}

const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

function pruefeBaum(listen: ListenBaum, ids: Set<number>): void {
  const knoten = new Map<number, (typeof listen)[number]>();
  for (const k of listen) {
    if (!Number.isInteger(k.id) || k.id < 1) throw new RangeError(`playlist node id ${k.id} is not a positive integer`);
    if (knoten.has(k.id)) throw new RangeError(`playlist node id ${k.id} is used twice`);
    knoten.set(k.id, k);
  }
  for (const k of listen) {
    if (k.eltern !== 0) {
      const e = knoten.get(k.eltern);
      if (e === undefined || !e.ordner) throw new RangeError(`playlist node ${k.id} has parent ${k.eltern}, which is no folder of the tree`);
    }
    for (let p = k.eltern, schritte = 0; p !== 0; p = knoten.get(p)?.eltern ?? 0) {
      if (p === k.id || ++schritte > listen.length) throw new RangeError(`playlist node ${k.id} is its own ancestor`);
    }
    if (k.ordner && k.tracks.length > 0) throw new RangeError(`playlist folder ${k.id} holds tracks`);
    for (const t of k.tracks) if (!ids.has(t)) throw new RangeError(`playlist ${k.id} names track ${t}, which is not in the track list`);
  }
}

/** The rows of every filled table of export.pdb. */
function zeilenVon(tracks: TrackSatz[], listen: ListenBaum, datum: string): Map<number, ZeilenSpez[]> {
  const sortiert = [...tracks].sort((a, b) => a.id - b.id);
  for (let i = 0; i < sortiert.length; i++) {
    const t = sortiert[i];
    if (!Number.isInteger(t.id) || t.id < 1) throw new RangeError(`track id ${t.id} is not a positive integer`);
    if (i > 0 && sortiert[i - 1].id === t.id) throw new RangeError(`track id ${t.id} is used twice`);
  }
  const kuenstler = new Namen(), genres = new Namen(), labels = new Namen(), schluessel = new Namen();
  const alben = new Namen();
  const albumKuenstler: number[] = [];
  const artwork = new Set<number>();
  const trackZeilen: ZeilenSpez[] = [];
  for (const t of sortiert) {
    const artist = kuenstler.id(t.kuenstler);
    const remixer = kuenstler.id(t.remixer);
    const album = alben.id(t.album);
    if (album > 0) albumKuenstler[album] = albumKuenstler[album] === undefined ? artist : albumKuenstler[album] === artist ? artist : 0;
    if (t.artwork_id > 0) artwork.add(t.artwork_id);
    trackZeilen.push(trackZeile({
      id: t.id, rate: t.rate_hz, groesse: t.groesse, artwork: t.artwork_id, key: schluessel.id(schluesselName(t.tonart)), label: labels.id(t.label),
      remixer, bitrate: t.bitrate_kbps ?? 0, tempo: t.bpm_x100 ?? 0, genre: genres.id(t.genre), album, artist, jahr: t.jahr ?? 0,
      bits: t.bits ?? 16, dauer: t.dauer_s, dateityp: t.dateityp, unbekannt2: Number.parseInt(t.sha.slice(0, 8), 16) || 0,
    }, {
      datumHinzu: datum, mixName: t.mix_name ?? '', analysePfad: anlzDatei(t.anlz_ordner, 'DAT'), analyseDatum: datum, kommentar: t.kommentar ?? '',
      titel: t.titel, dateiname: basename(t.stick_pfad), dateipfad: t.stick_pfad,
    }));
  }
  pruefeBaum(listen, new Set(sortiert.map((t) => t.id)));
  const eintraege: ZeilenSpez[] = [];
  for (const k of listen) k.tracks.forEach((id, i) => eintraege.push(eintragZeile(i + 1, id, k.id)));

  const aus = new Map<number, ZeilenSpez[]>();
  aus.set(TYP.tracks, trackZeilen);
  aus.set(TYP.genres, genres.namen.map((n, i) => namensZeile(i + 1, n)));
  aus.set(TYP.artists, kuenstler.namen.map((n, i) => artistZeile(i + 1, n)));
  aus.set(TYP.albums, alben.namen.map((n, i) => albumZeile(i + 1, n, albumKuenstler[i + 1] ?? 0)));
  aus.set(TYP.labels, labels.namen.map((n, i) => namensZeile(i + 1, n)));
  aus.set(TYP.keys, schluessel.namen.map((n, i) => schluesselZeile(i + 1, n)));
  aus.set(TYP.playlistTree, listen.map((k) => baumZeile(k)));
  aus.set(TYP.playlistEintraege, eintraege);
  aus.set(TYP.artwork, [...artwork].sort((a, b) => a - b).map((id) => artworkZeile(id, artworkPfad(id, false))));
  aus.set(TYP.verlauf, [verlaufZeile(sortiert.length, datum)]);
  return aus;
}

/** Splits rows into pages with the page's own packing rule; a dry run on a Heap gives the same answer as the real page. */
function packen(zeilen: ZeilenSpez[]): ZeilenSpez[][] {
  const seiten: ZeilenSpez[][] = [];
  let heap = new Heap(SEITE);
  let aktuell: ZeilenSpez[] = [];
  for (const z of zeilen) {
    if (!heap.hinzu(z.bytes)) {
      seiten.push(aktuell);
      heap = new Heap(SEITE);
      aktuell = [];
      heap.hinzu(z.bytes);
    }
    aktuell.push(z);
  }
  if (aktuell.length > 0) seiten.push(aktuell);
  return seiten;
}

function baueDatei(tabellen: readonly TabellenInfo[], zeilen: Map<number, ZeilenSpez[]>, sequenz: number): Buffer {
  const sb = new SeitenBauer();
  const gruppen = tabellen.map((t) => packen(zeilen.get(t.typ) ?? []));
  const index: number[] = [];
  const seiten: number[][] = [];
  const leer: number[] = [];
  tabellen.forEach((t, k) => {
    index[k] = sb.indexSeite(t.typ);
    if (gruppen[k].length > 0) seiten[k] = [sb.neueSeite(t.typ)];
    else {
      seiten[k] = [];
      leer[k] = sb.leerSeite();
    }
  });
  tabellen.forEach((t, k) => {
    for (let g = 1; g < gruppen[k].length; g++) seiten[k].push(sb.neueSeite(t.typ));
  });
  gruppen.forEach((gruppe, k) => {
    gruppe.forEach((rows, g) => {
      rows.forEach((z, slot) => {
        const bytes = Buffer.from(z.bytes);
        if (z.shift >= 0) bytes.writeUInt16LE(slot * SLOT_SCHRITT, z.shift);
        if (!sb.zeileHinzu(seiten[k][g], bytes)) throw new Error('page packing disagrees with the page writer');
      });
    });
  });
  let dahinter = sb.anzahl;
  tabellen.forEach((t, k) => {
    if (gruppen[k].length === 0) sb.tabelle(t.typ, index[k], index[k], leer[k]);
    else sb.tabelle(t.typ, index[k], seiten[k][seiten[k].length - 1], ++dahinter);
  });
  return sb.bytes(sequenz);
}

function optionen(opt: SchreibOptionen | undefined): { sequenz: number; datum: string } {
  const datum = opt?.datum ?? STANDARD_DATUM;
  if (!DATUM_FORM.test(datum)) throw new RangeError(`date ${datum} is not YYYY-MM-DD`);
  const sequenz = opt?.sequenz ?? 1;
  if (!Number.isInteger(sequenz) || sequenz < 0 || sequenz > 0xffffffff) throw new RangeError(`sequence ${sequenz} is not a u32`);
  return { sequenz, datum };
}

/** export.pdb: 20 tables; the tables of `TABELLEN` with form `befuellt` come from the tracks and the tree, `konstant` ones from the descriptor. */
export function schreibeExportPdb(tracks: TrackSatz[], listen: ListenBaum, opt?: SchreibOptionen): Buffer {
  const { sequenz, datum } = optionen(opt);
  const zeilen = zeilenVon(tracks, listen, datum);
  for (const t of TABELLEN) if (t.form === 'konstant' && t.typ !== TYP.verlauf) zeilen.set(t.typ, konstanteZeilen(t.typ));
  for (const t of TABELLEN) if (t.form === 'leer') zeilen.delete(t.typ);
  return baueDatei(TABELLEN, zeilen, sequenz);
}

/** exportExt.pdb: nine tables, every one in the empty form. */
export function schreibeExportExtPdb(opt?: Pick<SchreibOptionen, 'sequenz'>): Buffer {
  return baueDatei(TABELLEN_EXT, new Map(), optionen(opt).sequenz);
}
