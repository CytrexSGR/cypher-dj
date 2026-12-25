// The sound of a drum machine track: any audio source (file, catalogue sample, loop, module, sampler cut or one slice of it, core kit pad,
// factory sound) becomes a cut in `<cut store>/takt/` and the graph `tk-<cut id>` (sampler/bar.ts). The cut id is made of the source, the
// file's time stamp and the trimmed frames, so the same sound is cut once and a trim is always cut again from the source (nothing is changed
// in place). The cuts live beside the sampler's, not in its list, and get no sampler device: stepping through a folder must not fill the
// shelf. `neighbour` answers the previous and next sound of the same folder, kit role or cut.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { graphenOrdner } from '../graphs.ts';
import { kitsOrdnerVorgabe } from '../paths.ts';
import {
  ladeQuellAudio, legeSchnitt, liesSchnitt, listeSchnitte, loesePfadQuelle, samplerOrdner, werkPfad, SchnittFehler, SCHNITT_ID,
  type Ordner, type QuellAudio, type Quelle, type Schnitt,
} from './schnitt.ts';
import { dateiName, loeseAuf } from './file.ts';
import { schreibeTakt, TAKT_FRAMES_MAX } from './bar.ts';
import { AUDIO, TAKT_ROLES, factoryFolder, factoryKits } from './bar_kits.ts';
import { BREAKS_FOLDER, breakLabel, breakRef, factoryBreaks } from './bar_breaks.ts';

/** `sampler`: the cut store of the sampler (default `samplerOrdner()`); `bk`: the graph folder. The rest as in `Ordner`. */
export type KlangOrdner = { sampler?: string; bk?: string } & Pick<Ordner, 'loops' | 'module' | 'werk' | 'kits' | 'erlaubt' | 'katalogPfad'>;
/** `slices`: the sound is cut into that many equal slices for a track in SLICE mode (note n plays slice n); a sampler cut that has slices of
 *  its own keeps them. Absent: one hit. */
export type Klang = { quelle: Quelle; name?: string; ausschnitt?: [number, number]; slices?: number };
/** The slices a track gets when a sound becomes a break track. */
export const BREAK_SLICES = 16;

export const taktStore = (o: KlangOrdner): string => path.join(o.sampler ?? samplerOrdner(), 'takt');
const ordnerVon = (o: KlangOrdner): Ordner => ({
  ordner: taktStore(o), quellOrdner: o.sampler ?? samplerOrdner(), bk: o.bk, loops: o.loops, module: o.module, werk: o.werk, kits: o.kits,
  erlaubt: o.erlaubt, katalogPfad: o.katalogPfad,
});

/** The file a file-based source reads now; null for a source that is no single file. */
function dateiVon(q: Quelle, o: Ordner): string | null {
  if (q.art === 'factory') return werkPfad(q.ref, o);
  if (q.art === 'pfad') return loesePfadQuelle(q.ref, o);
  if (q.art === 'katalog') return o.katalogPfad?.(q.ref) ?? null;
  if (q.art === 'datei') {
    const i = q.ref.indexOf('/');
    return loeseAuf(i < 0 ? q.ref : q.ref.slice(0, i), i < 0 ? '' : q.ref.slice(i + 1), o);
  }
  if (q.art === 'pad') return path.join(o.kits ?? kitsOrdnerVorgabe(), q.ref.split('/')[0], 'kit.json');
  return null;
}
/** Part of the cut id: a file that changed on disk is cut again. */
function stempel(q: Quelle, o: Ordner): string {
  const f = dateiVon(q, o);
  if (f === null) return '';
  try { const st = fs.statSync(f); return `${Math.round(st.mtimeMs)}:${st.size}`; } catch { throw new SchnittFehler(404, 'quelle_unbekannt', `${path.basename(f)} is not on disk`); }
}

const slug = (name: string): string =>
  name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 19).replace(/-+$/, '') || 'hit';

/** The name a source carries without one of its own. */
function quellName(q: Quelle, o: Ordner, audio: () => QuellAudio): string {
  if (q.art === 'factory') {
    const [kit, datei] = q.ref.split('/'), werk = o.werk ?? factoryFolder();
    if (kit === BREAKS_FOLDER) {
      const all = factoryBreaks(werk), b = all.find((x) => x.file === datei);
      return b ? breakLabel(b, all) : dateiName(datei);
    }
    return factoryKits(werk).find((k) => k.slug === kit)?.sounds.find((s) => s.file === datei)?.name ?? dateiName(datei);
  }
  const f = q.art === 'pfad' || q.art === 'datei' || q.art === 'katalog' ? dateiVon(q, o) : null;
  return f ? dateiName(f) : audio().name;
}

const kurz = (name: string): string => name.trim().slice(0, 60).trim() || 'hit';
const gleicherSchnitt = (s: Schnitt, k: Klang): boolean =>
  s.quelle.art === k.quelle.art && s.quelle.ref === k.quelle.ref && s.quelle.stem === k.quelle.stem;

/** The source audio of a sound; a file over the sampler's 60 s is refused in words that say what to do instead. */
function quellAudio(q: Quelle, o: Ordner): QuellAudio {
  try { return ladeQuellAudio(q, o); } catch (e) {
    if (!(e instanceof SchnittFehler) || e.grund !== 'zu_lang') throw e;
    throw new SchnittFehler(e.code, e.grund, `${path.basename(dateiVon(q, o) ?? q.ref)} is longer than 60 s, too long for a drum track: cut the part you want in the sampler and drop that cut here`);
  }
}

/** The cut and graph of a sound: reused when the same source (same file state, same frames) was cut before, else made. It never holds more than the
 *  TAKT voice takes (30 s): the first 30 s of a longer source or of a longer range, settled before anything is written. */
export function prepareSound(k: Klang, o: KlangOrdner = {}): { graph: string; schnitt: Schnitt } {
  const ord = ordnerVon(o);
  let audio: QuellAudio | null = null;
  const lade = (): QuellAudio => (audio ??= quellAudio(k.quelle, ord));
  const name = kurz(k.name ?? quellName(k.quelle, ord, lade));
  const bereich: [number, number] | undefined = k.ausschnitt && [k.ausschnitt[0], Math.min(k.ausschnitt[1], k.ausschnitt[0] + TAKT_FRAMES_MAX)];
  const eigene = k.slices && k.quelle.art === 'cut' && !bereich ? liesSchnitt(k.quelle.ref, { ordner: ord.quellOrdner }) : null;
  const marken = eigene && eigene.grenzen.length > 2 ? eigene.grenzen : null;
  const schluessel = JSON.stringify([k.quelle.art, k.quelle.ref, k.quelle.stem ?? '', bereich ?? 'all', stempel(k.quelle, ord), name,
    ...(k.slices ? [marken ?? k.slices] : [])]);
  const id = `${slug(name)}-${crypto.createHash('sha256').update(schluessel).digest('hex').slice(0, 8)}`;
  let s = liesSchnitt(id, ord);
  const bk = o.bk ?? graphenOrdner();
  if (!s || !gleicherSchnitt(s, k) || !fs.existsSync(path.join(bk, 'samples', `smp-${id}.f32`))) {
    const q = lade();
    const ausschnitt = bereich ?? (q.frames > TAKT_FRAMES_MAX ? [0, TAKT_FRAMES_MAX] as [number, number] : undefined);
    const wie = marken && !ausschnitt ? { methode: 'hand', optionen: { grenzen: marken } }
      : k.slices ? { methode: 'raster', optionen: { scheiben: k.slices } } : { methode: 'ganz' };
    s = legeSchnitt({ quelle: k.quelle, name, ...wie, id, geraet: false, audio: q, ...(ausschnitt ? { ausschnitt } : {}) }, ord);
  }
  return { graph: schreibeTakt(s, { bk }).graph, schnitt: s };
}

/** The cut behind a TAKT graph; null for the placeholder or an unreadable cut. Cuts of the TAKT demo tool lie in the sampler store itself. */
export function soundOf(graph: string | null | undefined, o: KlangOrdner = {}): Schnitt | null {
  if (!graph?.startsWith('tk-')) return null;
  const id = graph.slice(3);
  if (!SCHNITT_ID.test(id)) return null;
  return liesSchnitt(id, { ordner: taktStore(o) }) ?? liesSchnitt(id, { ordner: o.sampler ?? samplerOrdner() });
}

const namen = new Map<string, string>();
/** The name shown on a track; cuts never change, so it is read once. */
export function soundName(graph: string | null | undefined, o: KlangOrdner = {}): string | null {
  if (!graph?.startsWith('tk-')) return null;
  const schluessel = `${o.sampler ?? ''}|${graph}`;
  let n = namen.get(schluessel);
  if (n === undefined) {
    const s = soundOf(graph, o);
    if (!s) return null;
    namen.set(schluessel, n = s.name);
  }
  return n;
}

const scheiben = new Map<string, number>();
/** The number of slices of the sample of a TAKT graph (1 for a plain hit, 0 for the placeholder or an unreadable cut); cuts never change. */
export function soundSlices(graph: string | null | undefined, o: KlangOrdner = {}): number {
  if (!graph?.startsWith('tk-')) return 0;
  const schluessel = `${o.sampler ?? ''}|${graph}`;
  let n = scheiben.get(schluessel);
  if (n === undefined) {
    const s = soundOf(graph, o);
    if (!s) return 0;
    scheiben.set(schluessel, n = s.grenzen.length - 1);
  }
  return n;
}

const SORT = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const geschwister = (datei: string): string[] => {
  let eintraege: fs.Dirent[] = [];
  try { eintraege = fs.readdirSync(path.dirname(datei), { withFileTypes: true }); } catch { return []; }
  return eintraege.filter((e) => !e.name.startsWith('.') && (e.isFile() || e.isSymbolicLink()) && AUDIO.test(e.name)).map((e) => e.name).sort((a, b) => SORT.compare(a, b));
};

/** The sounds the arrows walk through, and where the current one stands in them (-1: not among them). */
export type Liste = { klaenge: Klang[]; index: number };

/** `spur` (1..16) names the role of a track that has no sample yet. */
export function soundList(s: Schnitt | null, spur: number, o: KlangOrdner = {}): Liste {
  const ord = ordnerVon(o), werk = o.werk ?? factoryFolder();
  const fabrik = (rolle: string | undefined): Klang[] => factoryKits(werk)
    .flatMap((k) => k.sounds.filter((x) => x.role === rolle).map((x) => ({ quelle: { art: 'factory' as const, ref: `${k.slug}/${x.file}` } })));
  if (!s) return { klaenge: fabrik(TAKT_ROLES[spur - 1]?.id), index: -1 };
  const q = s.quelle;
  if (q.art === 'factory') {
    const [kit, datei] = q.ref.split('/');
    if (kit === BREAKS_FOLDER) {   // the breaks are a folder of their own: the arrows walk the list
      const klaenge: Klang[] = factoryBreaks(werk).map((b) => ({ quelle: { art: 'factory' as const, ref: breakRef(b) } }));
      return { klaenge, index: klaenge.findIndex((k) => k.quelle.ref === q.ref) };
    }
    const rolle = factoryKits(werk).find((k) => k.slug === kit)?.sounds.find((x) => x.file === datei)?.role;
    const klaenge = fabrik(rolle);
    return { klaenge, index: klaenge.findIndex((k) => k.quelle.ref === q.ref) };
  }
  if (q.art === 'pfad' || q.art === 'katalog' || q.art === 'datei') {
    let datei: string | null = null;
    try { datei = dateiVon(q, ord); } catch { /* the file went away: nothing to step through */ }
    if (datei === null) return { klaenge: [], index: -1 };
    const liste = geschwister(datei);
    // a sample root source keeps its root-relative form; every other one is a path inside the allowed folders
    const ref = (n: string): Quelle => (q.art === 'datei' ? { art: 'datei', ref: `${q.ref.slice(0, q.ref.lastIndexOf('/') + 1)}${n}` }
      : { art: 'pfad', ref: path.join(path.dirname(datei), n) });
    return { klaenge: liste.map((n) => ({ quelle: ref(n) })), index: liste.indexOf(path.basename(datei)) };
  }
  if (q.art === 'cut') {
    const quelle = liesSchnitt(q.ref, { ordner: ord.quellOrdner });
    const stuecke = quelle ? quelle.grenzen.slice(0, -1).map((von, i): [number, number] => [von, quelle.grenzen[i + 1]]) : [];
    const k = stuecke.findIndex(([von, bis]) => s.ausschnitt?.[0] === von && s.ausschnitt[1] === bis);
    if (quelle && k >= 0) return { klaenge: stuecke.map((ausschnitt, i) => ({ quelle: q, ausschnitt, name: `${quelle.name} ${i + 1}` })), index: k };
    const alle = listeSchnitte({ ordner: ord.quellOrdner });
    return { klaenge: alle.map((x) => ({ quelle: { art: 'cut' as const, ref: x.id } })), index: alle.findIndex((x) => x.id === q.ref) };
  }
  if (q.art === 'pad') {
    const [kit, note] = q.ref.split('/');
    let noten: number[] = [];
    try {
      const j = JSON.parse(fs.readFileSync(path.join(o.kits ?? kitsOrdnerVorgabe(), kit, 'kit.json'), 'utf8')) as { klaenge?: { note: number }[] };
      noten = (j.klaenge ?? []).map((x) => x.note).sort((a, b) => a - b);
    } catch { /* the kit went away */ }
    return { klaenge: noten.map((n) => ({ quelle: { art: 'pad' as const, ref: `${kit}/${n}` } })), index: noten.indexOf(Number(note)) };
  }
  return { klaenge: [], index: -1 };
}

/** The previous (-1) or next (+1) sound, wrapping around; null when there is nothing to step through. */
export function neighbour(s: Schnitt | null, spur: number, step: -1 | 1, o: KlangOrdner = {}): Klang | null {
  const { klaenge, index } = soundList(s, spur, o);
  if (klaenge.length === 0) return null;
  return klaenge[index < 0 ? (step > 0 ? 0 : klaenge.length - 1) : (index + step + klaenge.length) % klaenge.length];
}

/** The trimmed frames of a source of `frames` from fractions 0..1; the whole source is undefined (the same cut as before the trim). */
export function rangeOf(start: number, end: number, frames: number): [number, number] | undefined {
  const von = Math.round(start * frames), bis = Math.round(end * frames);
  return von <= 0 && bis >= frames ? undefined : [von, bis];
}

const spitzenLager = new Map<string, number[]>();
export const PEAKS = 400;
/** The waveform of the whole source of a cut as PEAKS values 0..1 (largest absolute sample per step); empty when the source cannot be read. */
export function sourcePeaks(s: Schnitt, o: KlangOrdner = {}): number[] {
  const ord = ordnerVon(o);
  let schluessel: string;
  try { schluessel = `${s.quelle.art}|${s.quelle.ref}|${s.quelle.stem ?? ''}|${stempel(s.quelle, ord)}`; } catch { return []; }
  let p = spitzenLager.get(schluessel);
  if (p) return p;
  let a: QuellAudio;
  try { a = ladeQuellAudio(s.quelle, ord); } catch { return []; }
  p = Array.from({ length: PEAKS }, (_, i) => {
    let m = 0;
    for (let k = Math.floor((i * a.frames) / PEAKS) * 2, bis = Math.max(k + 2, Math.floor(((i + 1) * a.frames) / PEAKS) * 2); k < bis && k < a.daten.length; k++) {
      const v = Math.abs(a.daten[k]);
      if (v > m) m = v;
    }
    return Math.round(Math.min(1, m) * 1000) / 1000;
  });
  if (spitzenLager.size > 64) spitzenLager.clear();
  spitzenLager.set(schluessel, p);
  return p;
}
