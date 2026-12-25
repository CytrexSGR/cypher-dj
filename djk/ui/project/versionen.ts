// Project versions (spec B10): copies of project.json under <project>/.versionen/. Automatic ones are made when a project is opened and then at most
// every five minutes while saves arrive (the LAST 20 are kept); named ones are never pruned. Media files are never copied.
// Writes are atomic (tmp + fsync + rename); sichereAuto never fails the caller: it logs and swallows its own errors.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import { SLUG } from '../collection.ts';
import { kitNamenImProjekt, schreibeKitBezuegeKarte } from './kit_bezug.ts';
import { AblageFehler } from './storage.ts';   // import cycle by design: only used inside methods, never at module load

export const VERSIONEN_ORDNER = '.versionen';
export interface VersionEintrag { id: string; zeit: string; name?: string; auto: boolean }
export interface VersionenOptionen { jetzt?: () => number; behalten?: number; abstandMs?: number }

const DATEI = /^(\d{8}T\d{9}Z)(?:--(.+))?\.json$/;
// The freeze of a kit (kit_rendition.ts) and the versions: a version file is never rewritten. Which frozen kit stands for a name of a version is kept
// beside the versions, { "<version id>": { "<name in the file>": "<frozen name>" } }, and applied when the version is read.
export const FASSUNGEN_DATEI = 'kit-fassungen.json';
type KitKarte = Record<string, Record<string, string>>;
const namenGemerkt = new Map<string, { stand: string; namen: string[] }>();   // the kit names of a version file, read once

// 20261123T100000000Z
export const stempel = (ms: number): string => new Date(ms).toISOString().replace(/[-:.]/g, '');
const zeitVon = (st: string): string =>
  `${st.slice(0, 4)}-${st.slice(4, 6)}-${st.slice(6, 8)}T${st.slice(9, 11)}:${st.slice(11, 13)}:${st.slice(13, 15)}.${st.slice(15, 18)}Z`;

function fsyncDatei(pfad: string): void {
  const fd = fs.openSync(pfad, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function fsyncOrdner(pfad: string): void {
  const fd = fs.openSync(pfad, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

export class Versionen {
  private readonly wurzel: string;
  private readonly jetzt: () => number;
  private readonly behalten: number;
  private readonly abstandMs: number;
  private readonly letzteAuto = new Map<string, number>();   // per slug: ms of the newest automatic copy (in memory, seeded from the folder)

  constructor(wurzel: string, opt: VersionenOptionen = {}) {
    this.wurzel = wurzel; this.jetzt = opt.jetzt ?? Date.now; this.behalten = opt.behalten ?? 20; this.abstandMs = opt.abstandMs ?? 300000;
  }

  ordner(slug: string): string {
    if (typeof slug !== 'string' || !SLUG.test(slug)) throw new Error('slug_ungueltig');
    return path.join(this.wurzel, slug, VERSIONEN_ORDNER);
  }

  liste(slug: string): VersionEintrag[] {
    let namen: string[];
    try { namen = fs.readdirSync(this.ordner(slug)); } catch { return []; }
    const aus: VersionEintrag[] = [];
    for (const n of namen) {
      const m = DATEI.exec(n);
      if (m === null) continue;
      aus.push({ id: n.slice(0, -5), zeit: zeitVon(m[1]), ...(m[2] !== undefined ? { name: m[2] } : {}), auto: m[2] === undefined });
    }
    return aus.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }

  // the bytes of a version; callers match the id against liste() first, it is never trusted as a path
  lies(slug: string, id: string): Buffer { return fs.readFileSync(path.join(this.ordner(slug), `${id}.json`)); }

  // atomic write of one version file under a free stamp (from `ms` upward, so two saves in one millisecond never overwrite)
  protected schreibe(slug: string, ms: number, name: string | null, bytes: Buffer): string {
    const o = this.ordner(slug);
    fs.mkdirSync(o, { recursive: true });
    for (;; ms++) {
      const id = name === null ? stempel(ms) : `${stempel(ms)}--${name}`;
      const ziel = path.join(o, `${id}.json`);
      if (fs.existsSync(ziel)) continue;
      const tmp = `${ziel}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, bytes); fsyncDatei(tmp);
        fs.renameSync(tmp, ziel);
      } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      fsyncOrdner(o);
      return id;
    }
  }

  private neuesteBytes(slug: string): Buffer | null {
    const l = this.liste(slug);
    if (l.length === 0) return null;
    try { return this.lies(slug, l[0].id); } catch { return null; }
  }

  // an automatic copy, never throws. 'oeffnen' always (unless identical to the newest version), 'speichern' only after the spacing.
  sichereAuto(slug: string, grund: 'oeffnen' | 'speichern', bytes?: Buffer): void {
    try {
      const jetzt = this.jetzt();
      let letzte = this.letzteAuto.get(slug);
      if (letzte === undefined) {
        const a = this.liste(slug).find((x) => x.auto);
        letzte = a === undefined ? -Infinity : Date.parse(a.zeit);
        this.letzteAuto.set(slug, letzte);
      }
      if (grund === 'speichern' && jetzt - letzte < this.abstandMs) return;
      const inhalt = bytes ?? fs.readFileSync(path.join(this.wurzel, slug, 'project.json'));
      const neu = this.neuesteBytes(slug);
      if (neu !== null && neu.equals(inhalt)) return;
      this.schreibe(slug, jetzt, null, inhalt);
      this.letzteAuto.set(slug, jetzt);
      this.raeume(slug);
    } catch (e) {
      // no project: nothing to copy, no noise
      if ((e as NodeJS.ErrnoException).code === 'ENOENT' && !fs.existsSync(path.join(this.wurzel, slug, 'project.json'))) return;
      console.error(`Versionen ${slug}: ${(e as Error).message}`); }
  }

  // a named copy, never pruned. The name loses / \ : * ? " < > | and control characters, whitespace collapses, 60 characters; empty is refused.
  // `bytes` default: the current project.json. Unlike sichereAuto this throws (the user asked for it).
  sichereBenannt(slug: string, name: string, bytes?: Buffer): string {
    const n = (typeof name === 'string' ? name : '').replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
    if (n === '') throw new AblageFehler(400, 'version_name_leer');
    const inhalt = bytes ?? fs.readFileSync(path.join(this.wurzel, slug, 'project.json'));
    return this.schreibe(slug, this.jetzt(), n, inhalt);
  }

  private kitKarte(slug: string): KitKarte {
    try { return JSON.parse(fs.readFileSync(path.join(this.ordner(slug), FASSUNGEN_DATEI), 'utf8')) as KitKarte; } catch { return {}; }
  }

  // Points the kit names of the parsed version `id` at the frozen kits that keep its sound.
  mitKitFassungen(slug: string, id: string, projekt: unknown): void {
    const k = this.kitKarte(slug)[id];
    if (k) schreibeKitBezuegeKarte(projekt, new Map(Object.entries(k)));
  }

  private kitNamen(datei: string): string[] {
    try {
      const st = fs.statSync(datei), stand = `${st.mtimeMs}:${st.size}`;
      let e = namenGemerkt.get(datei);
      if (e?.stand !== stand) { e = { stand, namen: kitNamenImProjekt(JSON.parse(fs.readFileSync(datei, 'utf8'))) }; namenGemerkt.set(datei, e); }
      return e.namen;
    } catch { return []; }   // unreadable: it cannot be restored either
  }

  // Reads the kit names of the project's versions ahead, one file per turn of the event loop: years of versions take seconds to parse, and the check
  // before a kit edit then answers from memory (namenGemerkt) instead of stopping the page server.
  async readAhead(slug: string): Promise<void> {
    if (!SLUG.test(slug)) return;
    for (const v of this.liste(slug)) {
      const datei = path.join(this.ordner(slug), `${v.id}.json`), known = namenGemerkt.has(datei);
      this.kitNamen(datei);
      if (!known) await new Promise<void>((ok) => setImmediate(ok));
    }
  }

  // the versions that play the kit `name` when restored, each with the names its file holds that stand for it
  private mitKit(slug: string, name: string, karte: KitKarte): { id: string; roh: string[] }[] {
    if (!SLUG.test(slug)) return [];
    return this.liste(slug).map((v) => ({ id: v.id,
      roh: this.kitNamen(path.join(this.ordner(slug), `${v.id}.json`)).filter((n) => (karte[v.id]?.[n] ?? n) === name) })).filter((v) => v.roh.length > 0);
  }

  nenntKit(slug: string, name: string): boolean { return this.mitKit(slug, name, this.kitKarte(slug)).length > 0; }

  // The freeze of `alt` as `neu`: every version that plays `alt` plays the frozen kit from now on.
  friereKit(slug: string, alt: string, neu: string): void {
    const karte = this.kitKarte(slug), treffer = this.mitKit(slug, alt, karte);
    if (treffer.length === 0) return;
    for (const t of treffer) for (const n of t.roh) (karte[t.id] ??= {})[n] = neu;
    schreibeAtomar(path.join(this.ordner(slug), FASSUNGEN_DATEI), JSON.stringify(karte, null, 1) + '\n',
      { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
  }

  // keeps the newest `behalten` automatic copies, named ones stay
  raeume(slug: string): void {
    const auto = this.liste(slug).filter((x) => x.auto);
    for (const v of auto.slice(this.behalten)) fs.rmSync(path.join(this.ordner(slug), `${v.id}.json`), { force: true });
  }
}
