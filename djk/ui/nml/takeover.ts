// Takes the collection of another DJ program (a collection.nml file) into the studio. Rules:
// - Tracks are matched by file name, size and length, so paths of another system or drive do not matter.
// - Nothing that was set here is overwritten; a second import adds only what is new, and nothing deleted here comes back.
// - Playlists and high ratings become collections, key and short comments fill empty tags.
// - Cues and loops are remembered in nml_import.json beside the hot cues and land when the hot cues of a prepared track are read
//   (landCues). A track that is prepared or added later gets them then.
import fs from 'node:fs';
import path from 'node:path';
import type { Nml, NmlCue, NmlTrack } from './read.ts';
import { placeCues, mergePads, signature, usableMap } from './grid.ts';
import { shiftSeconds } from './offset.ts';
import { schreibeAtomar } from '../atomar.ts';
import { KollektionFehler, MAX_KOLLEKTIONEN } from '../collections/model.ts';
import type { KollektionSpeicher, Quelle } from '../collections/store.ts';
import type { Hotcue, Fassung } from '../deck_operation.ts';

export interface LocalTrack { path: string; sha: string | null; durationS: number | null; camelot: string | null }
export interface TagSink { tagsVon(item: string): { tag: string }[]; setze(items: unknown, tags: unknown, an: boolean, quelle: 'nutzer' | 'agent'): number }
export interface TakeoverOptions {
  storeFile: () => string;
  bestand: string;
  /** Track files the library knows (from the catalog); may throw when there is no catalog. */
  library: () => LocalTrack[];
  /** The library files with this content; without it the whole library is searched. */
  pathsOf?: (sha: string) => string[];
  collections: () => KollektionSpeicher;
  tags?: () => TagSink | undefined;
  log?: (z: Record<string, unknown>) => void;
}
export interface Summary {
  tracks: number; found: number; elsewhere: number; cues: number; loops: number; playlists: number; broken: number;
  collections: number; added_to_collections: number; keys: number; comments: number; problems: number;
  unprepared: number; left_over: number; sentence: string;
}

interface Stored { sizeKb: number | null; durationS: number | null; cues: NmlCue[] }
interface Store {
  v: 1;
  tracks: Record<string, Stored[]>;
  /** Content sha of a matched track -> its entry in `tracks`: a prepared track knows its sha, not the name it had. */
  shas: Record<string, { name: string; sizeKb: number | null; durationS: number | null }>;
  done: Record<string, string[]>;
  lists: Record<string, { parts: string[]; shas: string[] }>;
  tagged: string[];
}
const emptyStore = (): Store => ({ v: 1, tracks: {}, shas: {}, done: {}, lists: {}, tagged: [] });
const PART = 500;   // items per collection (collections/model.ts)

export const nameKey = (file: string): string => file.normalize('NFC').toLowerCase();
const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
const sizeKbOf = (file: string): number | null => { try { return fs.statSync(file).size / 1024; } catch { return null; } };

// half a second for a length stored in whole seconds (nml/read.ts) and a little for the padding of an MP3, which the other program counts
const CLOSE_S = 0.65;

/** Does size and length fit? A changed size (tags written later) is accepted when the length agrees closely. */
export function sameRecording(a: { sizeKb: number | null; durationS: number | null }, sizeKb: number | null, durationS: number | null): boolean {
  const diff = a.durationS !== null && durationS !== null ? Math.abs(a.durationS - durationS) : null;
  if (diff !== null && diff > 2) return false;
  if (a.sizeKb === null || sizeKb === null) return diff !== null;
  return Math.abs(a.sizeKb - sizeKb) <= Math.max(2, a.sizeKb * 0.001) || (diff !== null && diff <= CLOSE_S);
}

// `file` is the workshop's byte copy of the source inside the material folder ("original.mp3"), not the path the track came from.
interface Material { file: string; sha: string | null; durationS: number | null; camelot: string | null; map: unknown }
function readMaterial(bestand: string, mid: string): Material | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(bestand, mid, 'material.json'), 'utf8')) as {
      quelle?: { datei?: unknown; sha256?: unknown; dauer_s?: unknown }; tonart?: { camelot?: unknown }; tempo_karte_quelle?: unknown };
    if (typeof m.quelle?.datei !== 'string') return null;
    return { file: m.quelle.datei, sha: typeof m.quelle.sha256 === 'string' ? m.quelle.sha256 : null,
      durationS: typeof m.quelle.dauer_s === 'number' ? m.quelle.dauer_s : null,
      camelot: typeof m.tonart?.camelot === 'string' ? m.tonart.camelot : null, map: m.tempo_karte_quelle };
  } catch { return null; }
}

export class NmlTakeover {
  private readonly o: TakeoverOptions;
  private cache: { sig: string; store: Store } | null = null;
  constructor(o: TakeoverOptions) { this.o = o; }

  private load(): Store | null {
    const file = this.o.storeFile();
    let sig: string;
    try { const st = fs.statSync(file); sig = `${file}:${st.ino}:${st.size}:${st.mtimeMs}`; } catch { return null; }
    if (this.cache?.sig === sig) return this.cache.store;
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8')) as Store;
      if (s?.v !== 1) return null;
      this.cache = { sig, store: s };
      return s;
    } catch (e) { this.o.log?.({ typ: 'nml_store_unreadable', text: (e as Error).message }); return null; }
  }

  private save(s: Store): void {
    schreibeAtomar(this.o.storeFile(), JSON.stringify(s), { mkdir: true });
    this.cache = null;
  }

  /** Library files by name, with the key their prepared version found; and the content shas of all prepared tracks. */
  private index(): { files: Map<string, LocalTrack[]>; prepared: Set<string> } {
    const keys = new Map<string, string | null>();
    let ids: string[] = [];
    try { ids = fs.readdirSync(this.o.bestand).filter((n) => /^[0-9a-f]{16}$/.test(n)); } catch { /* nothing prepared yet */ }
    for (const mid of ids) {
      const m = readMaterial(this.o.bestand, mid);
      if (m?.sha) keys.set(m.sha, m.camelot);
    }
    const files = new Map<string, LocalTrack[]>();
    const add = (t: LocalTrack): void => {
      const k = nameKey(fileName(t.path));
      const l = files.get(k);
      if (!l) files.set(k, [t]); else if (!l.some((x) => x.path === t.path)) l.push(t);
    };
    try { for (const t of this.o.library()) add({ ...t, camelot: t.camelot ?? (t.sha ? keys.get(t.sha) ?? null : null) }); }
    catch (e) { this.o.log?.({ typ: 'nml_no_catalog', text: (e as Error).message }); }
    return { files, prepared: new Set(keys.keys()) };
  }

  private match(t: NmlTrack, files: Map<string, LocalTrack[]>): LocalTrack | null {
    let best: LocalTrack | null = null, score = 0;
    for (const c of files.get(nameKey(t.file)) ?? []) {
      const size = sizeKbOf(c.path);
      if (size === null || !sameRecording(t, size, c.durationS)) continue;
      const s = 1 + (t.sizeKb !== null && Math.abs(t.sizeKb - size) <= 2 ? 2 : 0) + (c.path.endsWith(`${t.dir}/${t.file}`) ? 1 : 0) + (c.sha ? 1 : 0);
      if (s > score) { best = c; score = s; }
    }
    return best;
  }

  private survey(nml: Nml): { summary: Summary; matched: Map<string, LocalTrack>; pairs: [NmlTrack, LocalTrack][] } {
    const { files, prepared } = this.index();
    const matched = new Map<string, LocalTrack>();
    const pairs: [NmlTrack, LocalTrack][] = [];
    const summary: Summary = { tracks: nml.tracks.length, found: 0, elsewhere: 0, cues: 0, loops: 0, playlists: nml.playlists.filter((p) => p.refs.length > 0).length,
      broken: nml.broken, collections: 0, added_to_collections: 0, keys: 0, comments: 0, problems: 0, unprepared: 0, left_over: 0, sentence: '' };
    for (const t of nml.tracks) {
      const c = this.match(t, files);
      if (!c) {
        if (fs.existsSync(`/${t.dir}/${t.file}`)) summary.elsewhere++;
        continue;
      }
      summary.found++;
      matched.set(t.ref, c);
      pairs.push([t, c]);
      for (const q of t.cues) { if (q.kind === 'loop') summary.loops++; else if (q.kind === 'cue' || q.pad !== null) summary.cues++; }
      if (t.cues.some((q) => q.kind !== 'grid' || q.pad !== null) && !(c.sha && prepared.has(c.sha))) summary.unprepared++;
    }
    return { summary, matched, pairs };
  }

  preview(nml: Nml): Summary {
    const { summary: s } = this.survey(nml);
    s.sentence = `${s.found} of ${s.tracks} tracks are in your library, with ${s.cues} cues and ${s.loops} loops; the file has ${s.playlists} playlists.`
      + (s.elsewhere ? ` ${s.elsewhere} more are on this computer in folders the library does not know: add them with ADD FOLDER and read the file again.` : '')
      + (s.broken ? ` ${s.broken} broken entries are skipped.` : '');
    return s;
  }

  apply(nml: Nml, source: Quelle): Summary {
    const { summary: s, matched, pairs } = this.survey(nml);
    const store = this.load() ?? emptyStore();
    store.shas ??= {};

    // cues: remembered for every track of the file, also for the ones that are not here yet
    for (const t of nml.tracks) {
      if (!t.cues.some((c) => c.kind !== 'grid' || c.pad !== null)) continue;
      const key = nameKey(t.file);
      const list = Object.hasOwn(store.tracks, key) ? store.tracks[key] : (store.tracks[key] = []);
      const same = list.find((x) => x.sizeKb === t.sizeKb && x.durationS === t.durationS);
      if (!same) list.push({ sizeKb: t.sizeKb, durationS: t.durationS, cues: t.cues });
      else {
        const have = new Set(same.cues.map(signature));
        same.cues.push(...t.cues.filter((c) => !have.has(signature(c))));
      }
      const sha = matched.get(t.ref)?.sha;
      if (sha) store.shas[sha] = { name: key, sizeKb: t.sizeKb, durationS: t.durationS };
    }

    this.fillTags(store, pairs, source, s);

    const lists: { key: string; name: string; shas: string[] }[] = [];
    const shasOf = (tracks: (LocalTrack | undefined)[]): string[] => [...new Set(tracks.flatMap((c) => (c?.sha && /^[0-9a-f]{64}$/.test(c.sha) ? [c.sha] : [])))];
    for (const p of nml.playlists) lists.push({ key: [...p.folders, p.name].join('/'), name: p.name, shas: shasOf(p.refs.map((r) => matched.get(r))) });
    for (const stars of [5, 4]) lists.push({ key: `\u0000stars${stars}`, name: `Rated ${stars} stars`, shas: shasOf(pairs.filter(([t]) => t.stars === stars).map(([, c]) => c)) });
    for (const l of lists) this.fillCollection(store, l, source, s);

    this.save(store);
    s.sentence = `Taken over: ${s.cues} cues and ${s.loops} loops on ${s.found} tracks (they appear on the pads when a track is prepared and loaded), `
      + `${s.collections} new collections, ${s.keys} keys and ${s.comments} comments filled in.`
      + (s.unprepared ? ` ${s.unprepared} of the tracks with cues still need preparing.` : '')
      + (s.left_over ? ` ${s.left_over} ${s.left_over === 1 ? 'playlist' : 'playlists'} did not fit: the studio holds ${MAX_KOLLEKTIONEN} collections.` : '')
      + (s.problems ? ` ${s.problems} collections or tags could not be written.` : '');
    return s;
  }

  private fillTags(store: Store, pairs: [NmlTrack, LocalTrack][], source: Quelle, s: Summary): void {
    const tags = this.o.tags?.();
    if (!tags) return;
    const tagged = new Set(store.tagged);
    const who = source === 'andreas' ? 'nutzer' : 'agent';
    const byTag = new Map<string, { counter: 'keys' | 'comments'; marks: string[]; items: string[] }>();
    const planned = new Set<string>();
    for (const [t, c] of pairs) {
      if (!c.sha || !/^[0-9a-f]{64}$/.test(c.sha)) continue;
      const comment = t.comment.toLowerCase().replace(/\s+/g, ' ').trim();
      const want: [string, string, 'keys' | 'comments'][] = [];
      if (t.camelot && !c.camelot) want.push(['tonart', `tonart:${t.camelot}`, 'keys']);
      if (/^[a-z0-9][a-z0-9 -]{0,23}$/.test(comment)) want.push(['frei', `frei:${comment}`, 'comments']);
      for (const [kind, tag, counter] of want) {
        const mark = `${c.sha} ${kind}`, item = `datei:${c.sha}`;
        if (tagged.has(mark) || planned.has(mark)) continue;
        planned.add(mark);
        try {
          if (tags.tagsVon(item).some((x) => x.tag.startsWith(`${kind}:`))) { tagged.add(mark); continue; }
        } catch (e) { s.problems++; this.o.log?.({ typ: 'nml_tag', text: (e as Error).message }); continue; }
        let g = byTag.get(tag);
        if (!g) byTag.set(tag, g = { counter, marks: [], items: [] });
        g.marks.push(mark);
        g.items.push(item);
      }
    }
    for (const [tag, g] of byTag) {   // one transaction per tag and 500 items
      try {
        for (let i = 0; i < g.items.length; i += PART) {
          tags.setze(g.items.slice(i, i + PART), [tag], true, who);
          s[g.counter] += g.items.slice(i, i + PART).length;
          for (const m of g.marks.slice(i, i + PART)) tagged.add(m);
        }
      } catch (e) { s.problems++; this.o.log?.({ typ: 'nml_tag', text: (e as Error).message }); }
    }
    store.tagged = [...tagged];
  }

  // A playlist becomes a collection. What an earlier import added is not added again (so what was removed here stays removed), and a
  // collection that was deleted here is not made again. A collection of the same name that is not from an import is left alone.
  private fillCollection(store: Store, l: { key: string; name: string; shas: string[] }, source: Quelle, s: Summary): void {
    const prior = Object.hasOwn(store.lists, l.key) ? store.lists[l.key] : undefined;
    const had = new Set(prior?.shas ?? []);
    let fresh = l.shas.filter((x) => !had.has(x));
    if (!fresh.length) return;
    const col = this.o.collections();
    const base = (l.name.replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').trim() || 'Playlist').slice(0, 56);
    const parts = [...(prior?.parts ?? [])];
    const done: string[] = [...had];
    try {
      while (fresh.length) {
        let slug = parts.at(-1), room = 0;
        if (slug !== undefined) {
          try { room = PART - col.lies(slug).posten.length; }
          catch (e) { if (e instanceof KollektionFehler && e.code === 404) { done.push(...fresh); break; } throw e; }   // deleted here
        }
        if (slug === undefined || room <= 0) {
          slug = this.newCollection(col, parts.length ? `${base} (${parts.length + 1})` : base, source);
          parts.push(slug);
          s.collections++;
          room = PART;
        }
        const now = fresh.slice(0, room);
        fresh = fresh.slice(room);
        col.aendere(slug, { hinzu: now.map((sha) => ({ art: 'sample', sha })) }, source);
        done.push(...now);
        s.added_to_collections += now.length;
      }
    } catch (e) {
      if (e instanceof KollektionFehler && e.fehler === 'zu_viele') s.left_over++; else s.problems++;
      this.o.log?.({ typ: 'nml_collection', text: (e as Error).message });
    }
    if (parts.length) store.lists[l.key] = { parts, shas: done };
  }

  private newCollection(col: KollektionSpeicher, name: string, source: Quelle): string {
    for (let n = 1; ; n++) {
      try { return col.lege(n === 1 ? name : `${name} ${n}`, source).slug; }
      catch (e) { if (!(e instanceof KollektionFehler && e.fehler === 'name_vergeben') || n >= 20) throw e; }
    }
  }

  /** The imported cues that fit this prepared track, and a local file with its bytes (for the MP3 shift); null when there are none. */
  private waiting(store: Store, m: Material & { sha: string }, mid: string): { entry: Stored; file: string } | null {
    const copy = path.resolve(this.o.bestand, mid, m.file);
    let known: string[] | null = null;
    const paths = (): string[] => {
      if (known) return known;
      try { known = this.o.pathsOf ? this.o.pathsOf(m.sha) : this.o.library().filter((t) => t.sha === m.sha).map((t) => t.path); }
      catch (e) { this.o.log?.({ typ: 'nml_no_catalog', text: (e as Error).message }); known = []; }
      return known;
    };
    const of = (name: string): Stored[] => (Object.hasOwn(store.tracks, name) ? store.tracks[name] : []);
    let entry: Stored | undefined;
    const ref = store.shas && Object.hasOwn(store.shas, m.sha) ? store.shas[m.sha] : undefined;
    if (ref) entry = of(ref.name).find((x) => x.sizeKb === ref.sizeKb && x.durationS === ref.durationS);
    else {   // added to the library after the import: the library still knows its name
      for (const p of paths()) {
        const size = sizeKbOf(copy) ?? sizeKbOf(p);
        if (size !== null) entry = of(nameKey(fileName(p))).find((x) => sameRecording(x, size, m.durationS));
        if (entry) break;
      }
    }
    if (!entry) return null;
    const file = fs.existsSync(copy) ? copy : paths().find((p) => fs.existsSync(p));
    return file ? { entry, file } : null;   // no file here now: try again later
  }

  /**
   * Cues that wait for this version of a prepared track: the new pad set, or null when there is nothing to add. `current` are the hot cues
   * the version has now, `rasterFrames` its grid correction. `write` stores the pads; only after it returns the cues count as brought in.
   * `held` are pads that are set in the core only (a controller mapping): they count as taken and are not written.
   */
  landCues(f: Fassung, current: () => Record<string, Hotcue>, rasterFrames: () => number, write: (pads: Record<string, Hotcue>) => void,
    held: () => Record<string, Hotcue> = () => ({})): Record<string, Hotcue> | null {
    const store = this.load();
    if (!store) return null;   // no import ever: nothing changes
    const m = readMaterial(this.o.bestand, f.material_id);
    if (!m?.sha) return null;
    const found = this.waiting(store, { ...m, sha: m.sha }, f.material_id);
    if (!found) return null;
    const { entry, file } = found;
    const doneKey = `${f.material_id}_${Math.round(f.basis_bpm * 1000)}`;
    const done = new Set(store.done[doneKey] ?? []);
    if (entry.cues.every((c) => (c.kind === 'grid' && c.pad === null) || done.has(signature(c)))) return null;
    const shift = shiftSeconds(file);
    if (shift === null || !usableMap(m.map)) return null;
    const own = current(), core = held();
    const r = mergePads({ ...core, ...own }, placeCues(entry.cues, m.map, shift, rasterFrames() / (48000 * 60 / f.basis_bpm)), done);
    for (const nr of Object.keys(core)) if (!(nr in own) && r.pads[nr] === core[nr]) delete r.pads[nr];
    if (r.added) write(r.pads);
    store.done[doneKey] = [...done, ...r.seen];
    this.save(store);
    return r.added ? r.pads : null;
  }
}
