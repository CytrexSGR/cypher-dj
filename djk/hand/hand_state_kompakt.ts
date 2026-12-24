// proj_lage, hand side: an id filter (`spuren`) and a compact mode (`kompakt`) over the answer of GET /proj/aktuell?noten=zahl.
// The page answer of a real project is about 50 KB (insert values, knob values of 64 parameters, pattern code); an agent that only wants the
// mixer picture does not need any of it. Without the new arguments the answer is returned untouched (same object, byte for byte).
import { type Json, fehlerAntwort, ARR_TRACKS } from './hand_core.ts';

const MAX_SPUREN = ARR_TRACKS;
type Antwort = { code: number; j: Json };
type Zeile = Record<string, unknown>;

const istZeile = (x: unknown): x is Zeile => x !== null && typeof x === 'object' && !Array.isArray(x);
const ohne = (z: Zeile, namen: readonly string[]): Zeile => Object.fromEntries(Object.entries(z).filter(([k]) => !namen.includes(k)));

// an insert stage without its values: id, art, slot, an and whatever small identifying fields the kind has (graph, sc, key, preset, plugin ...)
const stufeKurz = (i: unknown): unknown => (istZeile(i) ? ohne(i, ['werte', 'parameter', 'stifte']) : i);
const stufenKurz = (z: Zeile): Zeile => (Array.isArray(z.inserts) ? { ...z, inserts: z.inserts.map(stufeKurz) } : z);

// a clip in short form; `ruht` shows only where it is true
function clipKurz(c: unknown): unknown {
  if (!istZeile(c)) return c;
  return { id: c.id, art: c.art, start_beat: c.start_beat, laenge_beats: c.laenge_beats, ...(c.ruht === true ? { ruht: true } : {}) };
}

function geraetKurz(g: unknown): unknown {
  if (!istZeile(g)) return g;
  const k = ohne(g, ['parameter', 'stifte']);
  return istZeile(g.parameter) ? { ...k, parameter_zahl: Object.keys(g.parameter).length } : k;
}

function spurKurz(s: unknown): unknown {
  if (!istZeile(s)) return s;
  let z = ohne(s, ['farbe', 'von', 'stammbaum', 'rack', 'zellen']);
  if (Array.isArray(s.zellen)) z = { ...z, zellen_belegt: s.zellen.filter((c) => istZeile(c) && typeof c.sha256 === 'string').length };
  if ('geraet' in z) z = { ...z, geraet: geraetKurz(z.geraet) };
  if (Array.isArray(z.clips)) z = { ...z, clips: z.clips.map(clipKurz) };
  return stufenKurz(z);
}

function leisteKurz(s: unknown): unknown {
  if (!istZeile(s)) return s;
  let z = ohne(s, ['farbe']);
  if (istZeile(z.hall)) z = { ...z, hall: { an: z.hall.an } };
  return stufenKurz(z);
}

const masterKurz = (m: unknown): unknown => (istZeile(m) ? stufenKurz(m) : m);

// the number of open comments of the project (field `kommentare`, hand tool proj_kommentare); added only when the project has comments, so the answer for
// an older project stays byte for byte as the server sent it
function mitKommentarZahl(r: Antwort): Antwort {
  if (r.code !== 200 || !istZeile(r.j) || !istZeile(r.j.projekt) || !Array.isArray(r.j.projekt.kommentare)) return r;
  const offen = r.j.projekt.kommentare.filter((k) => istZeile(k) && k.erledigt !== true).length;
  return { code: 200, j: { ...r.j, projekt: { ...r.j.projekt, kommentare_offen: offen } } as Json };
}

export function projLageForm(r0: Antwort, p: Json): Antwort {
  const r = mitKommentarZahl(r0);
  const hatSpuren = p.spuren !== undefined;
  const hatKompakt = p.kompakt !== undefined;
  const falsch = (text: string): Antwort => fehlerAntwort(400, 'argument_ungueltig', text);
  if (hatSpuren && (!Array.isArray(p.spuren) || p.spuren.length > MAX_SPUREN || !p.spuren.every((x) => typeof x === 'string' && x !== ''))) {
    return falsch(`spuren is a list of at most ${MAX_SPUREN} non-empty ids from proj_lage (tracks s<n>, groups g<n>, returns r<n>, and master)`);
  }
  if (hatKompakt && typeof p.kompakt !== 'boolean') return falsch('kompakt is true or false');
  const ids = hatSpuren ? (p.spuren as string[]) : null;
  const kompakt = p.kompakt === true;
  if (ids === null && !kompakt) return r;
  if (r.code !== 200 || !istZeile(r.j) || !istZeile(r.j.projekt)) return r;
  const pr = r.j.projekt;

  const gefunden = new Set<string>();
  const behalte = (liste: unknown, abschnitt: 'spuren' | 'gruppen' | 'returns'): unknown[] => {
    const alle = Array.isArray(liste) ? liste : [];
    return alle.filter((x) => {
      if (ids === null) return true;
      const id = istZeile(x) ? x.id : undefined;
      if (typeof id !== 'string' || !ids.includes(id)) return false;
      gefunden.add(id);
      return true;
    }).map((x) => (abschnitt === 'spuren' ? (kompakt ? spurKurz(x) : x) : (kompakt ? leisteKurz(x) : x)));
  };

  const projekt: Zeile = { ...pr };
  if ('spuren' in pr || ids !== null) projekt.spuren = behalte(pr.spuren, 'spuren');
  if ('gruppen' in pr || ids !== null) projekt.gruppen = behalte(pr.gruppen, 'gruppen');
  if ('returns' in pr || ids !== null) projekt.returns = behalte(pr.returns, 'returns');
  if (ids !== null) {
    if (ids.includes('master') && 'master' in pr) { gefunden.add('master'); if (kompakt) projekt.master = masterKurz(pr.master); }
    else delete projekt.master;
  } else if (kompakt && 'master' in pr) projekt.master = masterKurz(pr.master);

  const j: Zeile = { ...r.j, projekt };
  if (kompakt) j.kompakt = true;
  if (ids !== null) j.filter = { spuren: ids, nicht_gefunden: ids.filter((x) => !gefunden.has(x)) };
  return { code: 200, j: j as Json };
}
