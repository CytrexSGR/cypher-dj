// Phoenix task 12: turn a source (library loop, module track, file) into a playable Phoenix device. The analysis is one short child
// (`python -m werkstatt.phoenix analyse`); this part writes the PHXP file, the generated graph `phx-<k>-<n>` (the shape of `synth-phoenix` with that one
// file), its panel and, last, the record. A failed child or a refused write leaves nothing behind.
//
//   <bk>/samples/phx-<k>-<n>.phx          the partial file, the name of the device reserved by copying it with COPYFILE_EXCL
//   <bk>/phx-<k>-<n>.json                 the device graph (template: modular_dsp/demos/synth-phoenix.json, name and `dateien` replaced)
//   <bk>/panels/phx-<k>-<n>.json          its panel (template: modular_dsp/paneele/synth-phoenix.json)
//   <store>/phoenix/phx-<k>-<n>.json      the record, written last: a Phoenix sound exists only with this file
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GRAPH_NAME, graphenOrdner } from '../graphs.ts';
import { REPO } from '../paths.ts';
import { wavKopf } from '../project/recording.ts';
import { pythonVorgabe } from '../server_kopf.ts';
import { pruefeBkSchreiben } from './bk_schutz.ts';
import { SchnittFehler, ladeQuellAudio, samplerOrdner, type Ordner, type Quelle } from './schnitt.ts';
import { noteHz } from './tone.ts';
import { TON_SCHWELLE, erkenneGrundton } from './tone_hoehe.ts';

/** How the analysis child is started; tests give their own `programm` (a stub that writes a tiny file). */
export type PhoenixLauf = { python?: string; cwd?: string; programm?: string[]; zeitMs?: number };

export type Phoenix = {
  schema: 1; graph: string; datei: string; quelle: Quelle; grund?: number; f0_ref: number; f0_quelle: string;
  dauer_s: number; teiltoene: number; lebendig_mittel: number; erstellt: string;
};

/** A refusal of the analysis part; `detail` holds what varies (the text stays a literal sentence). */
export class PhoenixFehler extends SchnittFehler {
  readonly detail?: string;
  constructor(code: number, grund: string, text: string, detail?: string) { super(code, grund, text); if (detail !== undefined) this.detail = detail; }
}

export const ZEIT_MS = 120_000;
/** The device plays at most this many partial files: the new sound is file 0, the factory sounds of the template follow. */
export const DATEIEN_MAX = 8;
let belegt = false;                     // one analysis at a time per page server (the child decodes and analyses at full speed)
const NR_MAX = 99;
const K_MAX = 25;                       // `phx-` + k + `-` + 2 digits stays within the 32 characters of a graph name
const GRUND_MIN = 16, GRUND_MAX = 95;   // MIDI notes: 20.6 .. 1975 Hz, inside the 20..2000 Hz the analyser takes
// The analyser's `f0_quelle` code as the route names it. 3 means "--f0 was passed": the route tells whether the caller gave `grund` ('given') or the
// pitch detection of this server found it before the analysis ('detected').
const QUELLE_NAMEN: Record<number, string> = { 0: 'none', 1: 'harmonic', 2: 'estimate' };
const f0Name = (code: number, gegeben: boolean): string => (code === 3 ? (gegeben ? 'given' : 'detected') : QUELLE_NAMEN[code] ?? 'none');
const arg = (text: string): SchnittFehler => new SchnittFehler(400, 'argument_ungueltig', text);
const json = (x: unknown): string => `${JSON.stringify(x, null, 2)}\n`;
type Steuerung = Record<string, unknown> & { id?: string; options?: string[] };
type Panel = { geraet: Record<string, unknown>; sections?: { controls?: Steuerung[] }[] } & Record<string, unknown>;
const NAME_MAX = 32;                    // the longest option text a panel selector takes (graphs.ts, selector options); the full source name of a loop fits
const eigenerName = (name: string): string => { const t = name.trim().slice(0, NAME_MAX).trim(); return t === '' ? 'Source' : t; };

/** SOUND and SOUND B of a device with `namen.length` files: the knob ranges end at the last file (an index, 0-based as the block reads it),
 *  the panel shows them as a choice of those names (a selector of 2..8 options stores option i of n as i / (n - 1), which the range 0..n-1 turns back
 *  into the index). With one file there is nothing to choose: both controls leave the panel. SOUND B starts on the second file. */
export function passeKlangAn(g: { knoten: Record<string, unknown>[] }, p: Panel, namen: string[]): void {
  const n = namen.length;
  for (const k of g.knoten) {
    if (k.art !== 'regler' || (k.id !== 'klang' && k.id !== 'klangb')) continue;
    k.max = Math.max(1, n - 1);
    k.vorgabe = k.id === 'klangb' && n > 1 ? Math.round(1e6 / (n - 1)) / 1e6 : 0;
  }
  for (const z of p.sections ?? []) {
    z.controls = (z.controls ?? []).flatMap((c) => {
      if (c.id !== 'c5' && c.id !== 'c15') return [c];
      if (n < 2) return [];
      return [{ ...c, options: namen, default: c.id === 'c15' ? 1 : 0 }];
    });
  }
}
const phoenixGraphName = (k: string, n: number): string => `phx-${k}-${n}`;

/** The `k` of the device name: the source name as a-z, 0-9 and single dashes, at most 25 characters. */
export function phoenixKurz(name: string): string {
  const k = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, K_MAX).replace(/-+$/, '');
  return k === '' ? 'sound' : k;
}

const bkOrdner = (o: Ordner): string => o.bk ?? graphenOrdner();
const speicher = (o: Ordner): string => o.ordner ?? samplerOrdner();
const dateienVon = (graph: string, o: Ordner): { phx: string; graph: string; panel: string; satz: string } => ({
  phx: path.join(bkOrdner(o), 'samples', `${graph}.phx`), graph: path.join(bkOrdner(o), `${graph}.json`),
  panel: path.join(bkOrdner(o), 'panels', `${graph}.json`), satz: path.join(speicher(o), 'phoenix', `${graph}.json`),
});
const entferne = (...pfade: string[]): void => {
  for (const p of pfade) {
    try { fs.rmSync(p, { force: true }); } catch { /* the original error is the one to report */ }
  }
};

function schreibe(datei: string, inhalt: string, neu: boolean): boolean {
  pruefeBkSchreiben(datei);
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  const tmp = `${datei}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, inhalt);
    if (neu) fs.linkSync(tmp, datei); else fs.renameSync(tmp, datei);
    return true;
  } catch (e) {
    if (neu && (e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  } finally { fs.rmSync(tmp, { force: true }); }
}

type Lauf = { rc: number | null; signal: string | null; stdout: string; fehl: string; start: string | null; programm: string };
function lauf(o: PhoenixLauf, eingabe: string, ausgabe: string, f0: number | null): Promise<Lauf> {
  const programm = o.programm ?? [o.python ?? pythonVorgabe(), '-m', 'werkstatt.phoenix'];
  const args = [...programm.slice(1), 'analyse', eingabe, ausgabe, ...(f0 !== null ? ['--f0', f0.toFixed(4)] : [])];
  const opt = { cwd: o.cwd ?? path.join(REPO, 'djk', 'workshop'), timeout: o.zeitMs ?? ZEIT_MS, maxBuffer: 1 << 20, killSignal: 'SIGKILL' as const };
  return new Promise((ok) => {
    execFile(programm[0], args, opt, (e, stdout, stderr) => {
      const rc = e ? ((e as { code?: unknown }).code ?? null) : 0;
      const signal = (e as { signal?: string } | null)?.signal ?? null;
      const start = signal === null && typeof rc === 'string' ? rc : null;   // a string code without a signal: the child never started (ENOENT, EACCES)
      ok({ rc: typeof rc === 'number' ? rc : null, signal, stdout: String(stdout), fehl: String(stderr).slice(-2000), start, programm: programm[0] });
    });
  });
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const alsObjekt = (text: string): Record<string, unknown> | null => {
  try { const j = JSON.parse(text); return j !== null && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; }
};
const kopfVon = (datei: string): string => {
  try {
    const fd = fs.openSync(datei, 'r');
    try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); return b.toString('latin1'); } finally { fs.closeSync(fd); }
  } catch { return ''; }
};
const vorlage = (...teile: string[]): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(REPO, 'djk', 'instruments', 'modular_dsp', ...teile), 'utf8'));
const titelVon = (name: string): string => (`Phoenix · ${name}`.length <= 40 ? `Phoenix · ${name}` : `Phoenix · ${name.slice(0, 31).trimEnd()}…`);

/** The refusal for a child that failed: its exit, its kill by the time limit, or a missing or foreign file; the last line of stderr is appended. */
function analyseFehler(e: Lauf): SchnittFehler {
  if (e.start !== null) {
    return new PhoenixFehler(500, 'analyse_fehlgeschlagen', 'the interpreter of the analysis could not be started', `${e.programm}: ${e.start}`);
  }
  const grund = e.signal !== null ? `the analysis was stopped (${e.signal}), probably the time limit`
    : e.rc !== 0 ? `the analysis exited with ${String(e.rc)}` : 'the analysis wrote no usable file';
  const rest = e.fehl.trim().split('\n').pop()?.slice(0, 300) ?? '';
  return new SchnittFehler(500, 'analyse_fehlgeschlagen', `${grund}${rest !== '' ? `: ${rest}` : ''}`);
}

/** Makes a Phoenix sound of a source: decode, root (the MIDI note `grund`, else the detected one when its confidence is enough, else the analyser decides),
 *  the child, the files. Reason codes: bk_ordner_fehlt 409, analyse_fehlgeschlagen 500, argument_ungueltig 400, quelle_unbekannt 404, phoenix_voll 409,
 *  laeuft_schon 409 (another analysis is running). */
export async function legePhoenix(a: { quelle: Quelle; grund?: number }, o: Ordner & { phoenix?: PhoenixLauf } = {}): Promise<Phoenix> {
  if (a.quelle?.art === 'katalog') throw arg('quelle.art: loop, modul, datei or pfad expected');   // catalog sources come only from /sampler/datei/*
  if (a.grund !== undefined && !(Number.isInteger(a.grund) && a.grund >= GRUND_MIN && a.grund <= GRUND_MAX)) {
    throw arg(`grund: a MIDI note, a whole number ${GRUND_MIN}..${GRUND_MAX}, expected`);
  }
  const q = ladeQuellAudio(a.quelle, o);
  const k = phoenixKurz(q.name);
  pruefeBkSchreiben(dateienVon(phoenixGraphName(k, 1), o).graph);   // a test instance never gets as far as the child with the owner's folder
  const erkannt = a.grund === undefined ? erkenneGrundton(q.daten, 0, q.frames) : null;
  const sicher = erkannt !== null && erkannt.hz !== null && erkannt.konfidenz >= TON_SCHWELLE;
  const f0 = a.grund !== undefined ? noteHz(a.grund) : sicher ? erkannt.hz : null;

  if (belegt) throw new SchnittFehler(409, 'laeuft_schon', 'another Phoenix analysis is running: try again when it is done');
  belegt = true;
  const arbeit = fs.mkdtempSync(path.join(os.tmpdir(), 'phoenix-'));
  try {
    const wav = path.join(arbeit, 'quelle.wav'), phx = path.join(arbeit, 'klang.phx');
    fs.writeFileSync(wav, Buffer.concat([wavKopf(q.frames), Buffer.from(q.daten.buffer, q.daten.byteOffset, q.frames * 8)]));
    const e = await lauf(o.phoenix ?? {}, wav, phx, f0);
    const seite = path.join(arbeit, 'klang.json');
    const z = alsObjekt(e.stdout) ?? (fs.existsSync(seite) ? alsObjekt(fs.readFileSync(seite, 'utf8')) : null);
    if (e.rc !== 0 || kopfVon(phx) !== 'PHXP' || z === null || !zahl(z.f0_ref) || !zahl(z.duration_s) || !zahl(z.partials)) throw analyseFehler(e);
    const s: Phoenix = {
      schema: 1, graph: '', datei: '', quelle: { art: a.quelle.art, ref: a.quelle.ref, ...(a.quelle.stem !== undefined ? { stem: a.quelle.stem } : {}) },
      ...(a.grund !== undefined ? { grund: a.grund } : {}), f0_ref: z.f0_ref, f0_quelle: f0Name(zahl(z.f0_quelle) ? z.f0_quelle : 0, a.grund !== undefined),
      dauer_s: z.duration_s, teiltoene: z.partials, lebendig_mittel: zahl(z.lebendig_mittel) ? z.lebendig_mittel : 0, erstellt: new Date().toISOString(),
    };
    const graph = vorlage('demos', 'synth-phoenix.json') as { knoten: Record<string, unknown>[] };
    const panel = vorlage('paneele', 'synth-phoenix.json') as Panel;
    for (let nr = 1; nr <= NR_MAX; nr++) {
      const name = phoenixGraphName(k, nr), f = dateienVon(name, o);
      if (!GRAPH_NAME.test(name) || fs.existsSync(f.satz) || fs.existsSync(f.graph)) continue;
      pruefeBkSchreiben(f.phx);
      fs.mkdirSync(path.dirname(f.phx), { recursive: true });
      try { fs.copyFileSync(phx, f.phx, fs.constants.COPYFILE_EXCL); } catch (x) {
        if ((x as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw x;
      }
      // file 0 is the new sound (SOUND 1 by default), the factory sounds of the template follow (SOUND B 2 = the first of them, MORPH 0):
      // turning MORPH blends the new sound into a factory sound. The starter installs the factory files into the same <bk>/samples; one that is missing there is left out.
      const vorlagenDateien = (graph.knoten.find((n) => n.art === 'phoenix')?.dateien as string[] | undefined) ?? [];
      const vorlagenNamen = ((panel.sections?.flatMap((z) => z.controls ?? []).find((c) => c.id === 'c5')?.options) ?? []) as string[];
      const da = vorlagenDateien.map((n, i) => ({ n, name: vorlagenNamen[i] ?? `Sound ${i + 2}` })).filter((x) => fs.existsSync(path.join(path.dirname(f.phx), x.n)));
      const liste = [{ n: `${name}.phx`, name: eigenerName(q.name) }, ...da].slice(0, DATEIEN_MAX);
      const dateien = liste.map((x) => x.n);
      const g = { ...graph, name, knoten: graph.knoten.map((n) => (n.art === 'phoenix' ? { ...n, dateien } : n)) };
      const p = { ...panel, geraet: { ...panel.geraet, graph: name }, title: titelVon(q.name) };
      passeKlangAn(g, p, liste.map((x) => x.name));
      try {
        if (!schreibe(f.graph, json(g), true)) { entferne(f.phx); continue; }   // the name was taken meanwhile: the next number
        schreibe(f.panel, json(p), false);
        s.graph = name; s.datei = `${name}.phx`;
        schreibe(f.satz, json(s), false);
      } catch (x) { entferne(f.phx, f.graph, f.panel, f.satz); throw x; }
      return s;
    }
    throw new SchnittFehler(409, 'phoenix_voll', `the name ${k} already has ${NR_MAX} Phoenix sounds`);
  } finally { belegt = false; fs.rmSync(arbeit, { recursive: true, force: true }); }
}
