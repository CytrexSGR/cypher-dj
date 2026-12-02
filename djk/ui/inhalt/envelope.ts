// Content model contract (slice 1, task 1; spec docs/superpowers/specs/2026-12-02-content-model-ara-design.md C3 to C5): constants, types,
// hand-written checks (no schema library at run time) and the overlay merge. The text of the contract is djk/contract/inhalt.md, the schema
// djk/contract/inhalt.schema.json; the golden files in djk/contract/cases/inhalt/ are read by this module's test and by the Python twin
// (djk/inhalt/envelope.py), and the Python test also runs every golden file through the schema, so the three cannot drift.
// Every check returns null or one text that starts with the rule code: `<code>: <text>` (the codes are listed in inhalt.md).

export const FORMAT = 'cypherdj-inhalt/1';
export const KORREKTUR_FORMAT = 'cypherdj-inhalt-korrektur/1';
export const QUELLE_FORMAT = 'cypherdj-quelle/1';
export const ARTEN = ['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde', 'beats', 'onsets', 'lautheit', 'kurve', 'abschnitte', 'groove'] as const;
export type Art = (typeof ARTEN)[number];
// ARA's six content kinds carry `ara: true`; the cypher-dj extensions `ara: false` (never handed to an ARA peer)
export const ARA_ARTEN: ReadonlySet<Art> = new Set<Art>(['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde']);
// one value for the whole source: exactly one entry, corrected as a whole (piece `bereich` null)
export const EINZELWERT_ARTEN: ReadonlySet<Art> = new Set<Art>(['stimmung', 'lautheit', 'kurve', 'groove']);
// quarter kinds: every timed entry carries `s` (authoritative) and `viertel` (recomputed on read from the merged `tempo`)
export const VIERTEL_ARTEN: ReadonlySet<Art> = new Set<Art>(['takte', 'tonarten', 'akkorde', 'abschnitte']);
// kinds a stem inherits from its mix (C8, decision D4): same time axis and music; noten, onsets, lautheit, kurve describe the stem's own audio
export const GEERBTE_ARTEN: ReadonlySet<Art> = new Set<Art>(['tempo', 'beats', 'takte', 'tonarten', 'stimmung']);
export const GRADE = ['initial', 'erkannt', 'justiert', 'bestaetigt'] as const;
export type Grad = (typeof GRADE)[number];
export const MAX_KURVE_FRAMES = 1048576;   // 2^20
export const MAX_VON = 64;                 // characters of a piece's `von`

export type Eintrag = Record<string, unknown> & { grad?: Grad };
export interface Erzeuger { name: string; version: string }
export interface Umschlag {
  format: typeof FORMAT; art: Art; quelle_sha: string; ara: boolean; erzeuger: Erzeuger; grad: Grad; erzeugt: string;
  bereich?: [number, number]; eintraege: Eintrag[]; korrigiert?: number;   // `korrigiert` and `geerbt` only in a merged answer
  geerbt?: string;   // sha of the parent source the entries come from (C8); never stored
}
export interface Stueck { bereich: [number, number] | null; achse: 's' | 'viertel'; grad: 'justiert' | 'bestaetigt'; von: string; zeit: string; eintraege: Eintrag[] }
export interface Korrektur { format: typeof KORREKTUR_FORMAT; art: Art; quelle_sha: string; stuecke: Stueck[] }

const RANG: Record<string, number> = { initial: 0, erkannt: 1, justiert: 2, bestaetigt: 3 };
const SHA = /^[0-9a-f]{64}$/;
const ZEIT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$/;

// ---- entry fields per kind (the same table as $defs/eintrag_* of the schema) -----------------------------------------------------------
type Typ =
  | { t: 'zahl'; min?: number; exMin?: number; max?: number; nullbar?: boolean; optional?: boolean }
  | { t: 'ganz'; min?: number; max?: number }
  | { t: 'bool' } | { t: 'text' }
  | { t: 'aus'; werte: readonly number[] }
  | { t: 'feld'; von: Typ; n?: number; min?: number; max?: number };
const zahl = (o: { min?: number; exMin?: number; max?: number; nullbar?: boolean; optional?: boolean } = {}): Typ => ({ t: 'zahl', ...o });
const ganz = (min?: number, max?: number): Typ => ({ t: 'ganz', min, max });
const feld = (von: Typ, o: { n?: number; min?: number; max?: number } = {}): Typ => ({ t: 'feld', von, ...o });
const S = zahl({ min: 0 }), V = zahl(), KREIS = ganz(-15, 15), TEXT: Typ = { t: 'text' };
const INTERVALLE = feld(ganz(0, 255), { n: 12 });
const KONF = zahl({ nullbar: true, optional: true }); // detector-specific confidence; may be absent
const SPEC: Record<Art, Record<string, Typ>> = {
  noten: { frequenz_hz: zahl({ exMin: 0 }), ton: ganz(0, 127), lautstaerke: zahl({ min: 0, max: 1 }), start_s: S, anschlag_s: S, noten_dauer_s: zahl({ exMin: 0 }), signal_dauer_s: S },
  tempo: { s: S, viertel: V },
  takte: { zaehler: ganz(1, 64), nenner: { t: 'aus', werte: [1, 2, 4, 8, 16, 32, 64] }, s: S, viertel: V },
  stimmung: { a4_hz: zahl({ exMin: 0 }), cent: feld(V, { n: 12 }), grundton: KREIS, name: TEXT },
  tonarten: { grundton: KREIS, intervalle: INTERVALLE, name: TEXT, s: S, viertel: V, konf: KONF },
  akkorde: { grundton: KREIS, bass: KREIS, intervalle: INTERVALLE, name: TEXT, s: S, viertel: V, konf: KONF },
  beats: { s: S, eins: { t: 'bool' }, konf: zahl({ nullbar: true }) },
  onsets: { s: S, staerke: V },
  lautheit: { lufs_integriert: zahl({ nullbar: true }), true_peak_db: zahl({ nullbar: true }), lufs_je_takt: feld(zahl({ nullbar: true })) },
  kurve: { sr: ganz(1), hop: ganz(1), f0_ct: feld(V, { min: 1, max: MAX_KURVE_FRAMES }), konf: feld(V, { min: 1, max: MAX_KURVE_FRAMES }) },
  abschnitte: { name: TEXT, von_s: S, bis_s: S, von_viertel: V, bis_viertel: V },
  groove: { swing: V, versatz_ms: feld(V, { n: 16 }) },
};

type Fehler = [string, string];
const text = (f: Fehler | null): string | null => (f ? `${f[0]}: ${f[1]}` : null);
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const istZahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function wertFehler(typ: Typ, w: unknown, pfad: string): Fehler | null {
  switch (typ.t) {
    case 'zahl':
      if (w === null && typ.nullbar) return null;
      if (!istZahl(w)) return ['eintrag', `${pfad} must be a finite number${typ.nullbar ? ' or null' : ''}`];
      if (typ.min !== undefined && w < typ.min) return ['eintrag', `${pfad} must be at least ${typ.min}`];
      if (typ.exMin !== undefined && w <= typ.exMin) return ['eintrag', `${pfad} must be greater than ${typ.exMin}`];
      if (typ.max !== undefined && w > typ.max) return ['eintrag', `${pfad} must be at most ${typ.max}`];
      return null;
    case 'ganz':
      if (!istZahl(w) || !Number.isInteger(w)) return ['eintrag', `${pfad} must be an integer`];
      if (typ.min !== undefined && w < typ.min) return ['eintrag', `${pfad} must be at least ${typ.min}`];
      if (typ.max !== undefined && w > typ.max) return ['eintrag', `${pfad} must be at most ${typ.max}`];
      return null;
    case 'bool': return typeof w === 'boolean' ? null : ['eintrag', `${pfad} must be a boolean`];
    case 'text': return typeof w === 'string' ? null : ['eintrag', `${pfad} must be a string`];
    case 'aus': return typeof w === 'number' && typ.werte.includes(w) ? null : ['eintrag', `${pfad} must be one of ${typ.werte.join(', ')}`];
    case 'feld': {
      if (!Array.isArray(w)) return ['eintrag', `${pfad} must be an array`];
      if (typ.n !== undefined && w.length !== typ.n) return ['feldlaenge', `${pfad} must have exactly ${typ.n} entries, not ${w.length}`];
      if (typ.min !== undefined && w.length < typ.min) return ['eintrag', `${pfad} must have at least ${typ.min} entries`];
      if (typ.max !== undefined && w.length > typ.max) return ['feld_zu_lang', `${pfad} must have at most ${typ.max} entries, not ${w.length}`];
      for (let i = 0; i < w.length; i++) { const f = wertFehler(typ.von, w[i], `${pfad}[${i}]`); if (f) return f; }
      return null;
    }
  }
}

// position of an entry on the source axis in seconds (what the merge cuts on)
export function position(art: Art, e: Record<string, unknown>): number {
  return (art === 'noten' ? e.start_s : art === 'abschnitte' ? e.von_s : e.s) as number;
}

// grade rule of an entry: `erlaubt` lists the grades its layer may carry, `code` is the rule that refuses another one
interface GradRegel { erlaubt: readonly Grad[]; code: string; verlangt: boolean }
const REGEL_ERKANNT: GradRegel = { erlaubt: ['initial', 'erkannt'], code: 'grad_erkannt', verlangt: false };
const REGEL_STUECK: GradRegel = { erlaubt: ['justiert', 'bestaetigt'], code: 'stueck_grad', verlangt: false };
const REGEL_VERSCHMOLZEN: GradRegel = { erlaubt: GRADE, code: 'eintrag', verlangt: true };

function eintragFehler(art: Art, e: unknown, pfad: string, regel: GradRegel): Fehler | null {
  if (!istObjekt(e)) return ['eintrag', `${pfad} must be an object`];
  const spec = SPEC[art];
  for (const k of Object.keys(e)) if (!(k in spec) && k !== 'grad') return ['eintrag', `${pfad}: unknown field "${k}"`];
  for (const [k, typ] of Object.entries(spec)) if (!(k in e) && !('optional' in typ && typ.optional)) return ['eintrag', `${pfad}: missing field "${k}"`];
  if ('grad' in e) {
    if (!(GRADE as readonly unknown[]).includes(e.grad)) return ['eintrag', `${pfad}.grad must be one of ${GRADE.join(', ')}`];
    if (!regel.erlaubt.includes(e.grad as Grad)) return [regel.code, `${pfad}.grad "${e.grad}" is not allowed here (allowed: ${regel.erlaubt.join(', ')})`];
  } else if (regel.verlangt) return ['eintrag', `${pfad}: missing field "grad"`];
  for (const [k, typ] of Object.entries(spec)) { if (!(k in e)) continue; const f = wertFehler(typ, e[k], `${pfad}.${k}`); if (f) return f; }
  if (art === 'kurve' && (e.f0_ct as unknown[]).length !== (e.konf as unknown[]).length) return ['kurve_laenge', `${pfad}: f0_ct and konf must have the same length`];
  if (art === 'abschnitte' && !((e.bis_s as number) > (e.von_s as number))) return ['abschnitt_spanne', `${pfad}: bis_s must be greater than von_s`];
  return null;
}

// entries one by one, then the order: positions strictly increasing
function listeFehler(art: Art, liste: unknown[], pfad: string, regel: GradRegel): Fehler | null {
  for (let i = 0; i < liste.length; i++) { const f = eintragFehler(art, liste[i], `${pfad}[${i}]`, regel); if (f) return f; }
  if (!EINZELWERT_ARTEN.has(art)) {
    for (let i = 1; i < liste.length; i++) {
      if (!(position(art, liste[i] as Record<string, unknown>) > position(art, liste[i - 1] as Record<string, unknown>))) return ['reihenfolge', `${pfad}[${i}]: positions must be strictly increasing`];
    }
  }
  return null;
}

function schluesselFehler(x: Record<string, unknown>, pflicht: readonly string[], frei: readonly string[], pfad: string): Fehler | null {
  for (const k of Object.keys(x)) if (!pflicht.includes(k) && !frei.includes(k)) return ['eigenschaft', `${pfad}unknown property "${k}"`];
  for (const k of pflicht) if (!(k in x)) return ['eigenschaft', `${pfad}missing property "${k}"`];
  return null;
}

const bereichGueltig = (b: unknown): b is [number, number] => Array.isArray(b) && b.length === 2 && istZahl(b[0]) && istZahl(b[1]) && b[0] >= 0 && b[0] < b[1];
const artVon = (x: unknown): x is Art => typeof x === 'string' && (ARTEN as readonly string[]).includes(x);

function umschlagFehler(x: unknown, verschmolzen: boolean): Fehler | null {
  if (!istObjekt(x)) return ['form', 'the envelope must be an object'];
  if (x.format !== FORMAT) return ['format', `format must be "${FORMAT}"`];
  if (!artVon(x.art)) return ['art_unbekannt', `unknown kind "${String(x.art)}"`];
  const art = x.art;
  if (!verschmolzen && 'geerbt' in x) return ['geerbt_gespeichert', 'geerbt exists only in a merged answer and is never stored in a file'];
  const f0 = schluesselFehler(x, ['format', 'art', 'quelle_sha', 'ara', 'erzeuger', 'grad', 'erzeugt', 'eintraege'], verschmolzen ? ['bereich', 'korrigiert', 'geerbt'] : ['bereich'], '');
  if (f0) return f0;
  if (typeof x.quelle_sha !== 'string' || !SHA.test(x.quelle_sha)) return ['quelle_sha', 'quelle_sha must be 64 lower-case hex characters'];
  if (x.ara !== ARA_ARTEN.has(art)) return ['ara_flag', `ara must be ${ARA_ARTEN.has(art)} for kind ${art}`];
  const ez = x.erzeuger;
  if (!istObjekt(ez) || schluesselFehler(ez, ['name', 'version'], [], '') || typeof ez.name !== 'string' || !ez.name || typeof ez.version !== 'string' || !ez.version) {
    return ['erzeuger', 'erzeuger must be {name, version} with two non-empty strings'];
  }
  if (!(GRADE as readonly unknown[]).includes(x.grad)) return ['grad', `grad must be one of ${GRADE.join(', ')}`];
  if (!verschmolzen && !REGEL_ERKANNT.erlaubt.includes(x.grad as Grad)) return ['grad_erkannt', 'a detected layer carries only the grades initial and erkannt'];
  if (typeof x.erzeugt !== 'string' || !ZEIT.test(x.erzeugt)) return ['erzeugt', 'erzeugt must be ISO 8601 UTC like 2026-12-02T08:00:00Z'];
  if (verschmolzen && 'korrigiert' in x && !(Number.isInteger(x.korrigiert) && (x.korrigiert as number) >= 0)) return ['korrigiert', 'korrigiert must be an integer of at least 0'];
  if ('geerbt' in x && (typeof x.geerbt !== 'string' || !SHA.test(x.geerbt))) return ['geerbt', 'geerbt must be 64 lower-case hex characters'];
  if ('bereich' in x && !bereichGueltig(x.bereich)) return ['bereich', 'bereich must be [a_s, b_s] with 0 <= a_s < b_s'];
  if (!Array.isArray(x.eintraege)) return ['eintraege', 'eintraege must be an array'];
  const n = x.eintraege.length;
  if (verschmolzen) {
    if (EINZELWERT_ARTEN.has(art) && n > 1) return ['einzelwert_anzahl', `kind ${art} holds one value, not ${n}`];
  } else if (x.grad === 'initial') {
    if (n !== 0) return ['initial_nicht_leer', 'grade initial means nothing was found: eintraege must be empty'];
  } else if (art === 'tempo' && n < 2) return ['tempo_zu_kurz', 'tempo needs at least two entries'];
  else if (EINZELWERT_ARTEN.has(art) && n !== 1) return ['einzelwert_anzahl', `kind ${art} holds exactly one value, not ${n}`];
  else if (n === 0) return ['erkannt_leer', 'grade erkannt needs entries (grade initial with an empty list says nothing was found)'];
  return listeFehler(art, x.eintraege, 'eintraege', verschmolzen ? REGEL_VERSCHMOLZEN : REGEL_ERKANNT);
}

/** a detected layer (`<art>.json`) */
export function pruefeUmschlag(x: unknown): string | null { return text(umschlagFehler(x, false)); }
/** the merged answer of a read: every grade allowed, every entry carries its grade, `korrigiert` allowed */
export function pruefeVerschmolzen(x: unknown): string | null { return text(umschlagFehler(x, true)); }

function stueckFehler(art: Art, s: unknown, pfad: string): Fehler | null {
  if (!istObjekt(s)) return ['form', `${pfad} must be an object`];
  const f0 = schluesselFehler(s, ['bereich', 'achse', 'grad', 'von', 'zeit', 'eintraege'], [], `${pfad}: `);
  if (f0) return f0;
  if (s.achse !== 's') return ['achse', `${pfad}.achse must be "s" (corrections are tied to source seconds)`];
  if (s.grad !== 'justiert' && s.grad !== 'bestaetigt') return ['stueck_grad', `${pfad}.grad must be justiert or bestaetigt`];
  if (typeof s.von !== 'string' || s.von.length < 1 || s.von.length > MAX_VON) return ['von', `${pfad}.von must be a string of 1 to ${MAX_VON} characters`];
  if (typeof s.zeit !== 'string' || !ZEIT.test(s.zeit)) return ['zeit', `${pfad}.zeit must be ISO 8601 UTC like 2026-12-02T08:00:00Z`];
  const einzel = EINZELWERT_ARTEN.has(art);
  if (einzel) { if (s.bereich !== null) return ['bereich_einzelwert', `${pfad}.bereich must be null for the single-value kind ${art}`]; }
  else if (!bereichGueltig(s.bereich)) return ['bereich', `${pfad}.bereich must be [von_s, bis_s] with 0 <= von_s < bis_s`];
  if (!Array.isArray(s.eintraege)) return ['eintraege', `${pfad}.eintraege must be an array`];
  if (einzel && s.eintraege.length !== 1) return ['einzelwert_anzahl', `${pfad}: kind ${art} holds exactly one value, not ${s.eintraege.length}`];
  const f1 = listeFehler(art, s.eintraege, `${pfad}.eintraege`, REGEL_STUECK);
  if (f1) return f1;
  if (!einzel) {
    const [von, bis] = s.bereich as [number, number];
    for (let i = 0; i < s.eintraege.length; i++) {
      const p = position(art, s.eintraege[i] as Record<string, unknown>);
      if (!(p >= von && p < bis)) return ['stueck_ausserhalb', `${pfad}.eintraege[${i}]: position ${p} lies outside [${von}, ${bis})`];
    }
  }
  return null;
}

/** one correction piece of kind `art` (the door of the correction path checks a piece before it is written) */
export function pruefeStueck(art: Art, s: unknown): string | null {
  return artVon(art) ? text(stueckFehler(art, s, 'stueck')) : 'art_unbekannt: unknown kind';
}

/** a correction overlay (`<art>.korrektur.json`) */
export function pruefeKorrektur(x: unknown): string | null {
  if (!istObjekt(x)) return 'form: the overlay must be an object';
  if (x.format !== KORREKTUR_FORMAT) return `format: format must be "${KORREKTUR_FORMAT}"`;
  if (!artVon(x.art)) return `art_unbekannt: unknown kind "${String(x.art)}"`;
  const f0 = schluesselFehler(x, ['format', 'art', 'quelle_sha', 'stuecke'], [], '');
  if (f0) return text(f0);
  if (typeof x.quelle_sha !== 'string' || !SHA.test(x.quelle_sha)) return 'quelle_sha: quelle_sha must be 64 lower-case hex characters';
  if (!Array.isArray(x.stuecke)) return 'stuecke: stuecke must be an array';
  for (let i = 0; i < x.stuecke.length; i++) { const f = stueckFehler(x.art, x.stuecke[i], `stuecke[${i}]`); if (f) return text(f); }
  return null;
}

export const ABGELEITET_ARTEN: readonly string[] = ['stem'];   // slice 2: only stems link back to their mix
export const MAX_ABGELEITET_NAME = 32;
export interface Abgeleitet { sha: string; art: 'stem'; name?: string }

/** the `abgeleitet_von` link of a source record: null or { sha, art: "stem", name? } */
export function pruefeAbgeleitet(x: unknown): string | null {
  if (x === null) return null;
  if (!istObjekt(x)) return 'abgeleitet_von: abgeleitet_von must be null or an object {sha, art, name?}';
  const f0 = schluesselFehler(x, ['sha', 'art'], ['name'], 'abgeleitet_von ');
  if (f0) return text(['abgeleitet_von', f0[1]]);
  if (typeof x.sha !== 'string' || !SHA.test(x.sha)) return 'abgeleitet_von: abgeleitet_von.sha must be 64 lower-case hex characters';
  if (!ABGELEITET_ARTEN.includes(x.art as string)) return `abgeleitet_von: abgeleitet_von.art must be one of ${ABGELEITET_ARTEN.join(', ')}`;
  if ('name' in x && (typeof x.name !== 'string' || x.name.length < 1 || x.name.length > MAX_ABGELEITET_NAME)) {
    return `abgeleitet_von: abgeleitet_von.name must be a string of 1 to ${MAX_ABGELEITET_NAME} characters`;
  }
  return null;
}

/** the source record (`quelle.json`) */
export function pruefeQuelle(x: unknown): string | null {
  if (!istObjekt(x)) return 'form: the source record must be an object';
  if (x.format !== QUELLE_FORMAT) return `format: format must be "${QUELLE_FORMAT}"`;
  const f0 = schluesselFehler(x, ['format', 'sha', 'frames', 'sr', 'kanaele', 'erster_pfad', 'gesehen', 'abgeleitet_von'], [], '');
  if (f0) return text(f0);
  if (typeof x.sha !== 'string' || !SHA.test(x.sha)) return 'quelle_sha: sha must be 64 lower-case hex characters';
  for (const [k, min] of [['frames', 0], ['sr', 1], ['kanaele', 1]] as const) {
    if (!istZahl(x[k]) || !Number.isInteger(x[k]) || (x[k] as number) < min) return `quelle_feld: ${k} must be an integer of at least ${min}`;
  }
  if (typeof x.erster_pfad !== 'string') return 'quelle_feld: erster_pfad must be a string';
  if (typeof x.gesehen !== 'string' || !ZEIT.test(x.gesehen)) return 'zeit: gesehen must be ISO 8601 UTC like 2026-12-02T08:00:00Z';
  return pruefeAbgeleitet(x.abgeleitet_von);
}

/** the axis a correction range of this kind is written on: always `s`; single-value kinds have no range (null) */
export function achseVon(art: Art): 's' | 'viertel' | null { return EINZELWERT_ARTEN.has(art) ? null : 's'; }

/** the lowest grade of a non-empty list (initial < erkannt < justiert < bestaetigt) */
export function niedrigsterGrad(g: readonly Grad[]): Grad {
  if (g.length === 0) throw new RangeError('niedrigsterGrad needs at least one grade');
  return g.reduce((a, b) => (RANG[b] < RANG[a] ? b : a));
}

/**
 * The read: detected entries (each gets its own grade or the object's), then each piece in file order cuts [von, bis) out of the list and inserts
 * its entries with the piece's grade (the later piece wins in an overlap; a single-value piece replaces everything); sorted by position (stable).
 * The grade is the lowest of the entries (of the pieces when no entry is left, else of the detected object); `erzeuger` and `erzeugt` are the detected
 * layer's, `korrigiert` the number of pieces. Without a detected layer the producer is `{korrektur, 1}` and `erzeugt` that of the last piece.
 * Nothing known (no layer, or only an overlay without pieces) gives null. Inputs are not changed; they must have passed the checks.
 */
export function verschmelze(erkannt: Umschlag | null, korrektur: Korrektur | null): Umschlag | null {
  const stuecke = korrektur?.stuecke ?? [];
  if (!erkannt && stuecke.length === 0) return null;
  const basis = (erkannt ?? korrektur) as { art: Art; quelle_sha: string };
  if (erkannt && korrektur) {
    if (korrektur.quelle_sha !== erkannt.quelle_sha) throw new Error('verschmelze: the layers belong to different sources (sha)');
    if (korrektur.art !== erkannt.art) throw new Error('verschmelze: the layers are of different kinds (art)');
  }
  const art = basis.art;
  let liste: Eintrag[] = erkannt ? erkannt.eintraege.map((e) => ({ ...structuredClone(e), grad: e.grad ?? erkannt.grad })) : [];
  for (const st of stuecke) {
    const neu = st.eintraege.map((e) => ({ ...structuredClone(e), grad: st.grad }));
    if (st.bereich === null) liste = neu;
    else {
      const [von, bis] = st.bereich;
      liste = liste.filter((e) => { const p = position(art, e); return !(p >= von && p < bis); }).concat(neu);
    }
  }
  if (!EINZELWERT_ARTEN.has(art)) liste.sort((a, b) => position(art, a) - position(art, b));   // single-value kinds have no position
  const grad = liste.length ? niedrigsterGrad(liste.map((e) => e.grad as Grad)) : stuecke.length ? niedrigsterGrad(stuecke.map((s) => s.grad)) : (erkannt as Umschlag).grad;
  const r: Umschlag = {
    format: FORMAT, art, quelle_sha: basis.quelle_sha, ara: ARA_ARTEN.has(art),
    erzeuger: erkannt ? { ...erkannt.erzeuger } : { name: 'korrektur', version: '1' },
    grad, erzeugt: erkannt ? erkannt.erzeugt : stuecke[stuecke.length - 1].zeit,
    eintraege: liste, korrigiert: stuecke.length,
  };
  if (erkannt?.bereich) r.bereich = [...erkannt.bereich];
  return r;
}
