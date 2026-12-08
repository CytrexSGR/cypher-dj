// Helpers of the area tests (plan task 22): a router with the area behind fake request and response objects, a seam to systemd that runs the plan and
// the run in this process (so the whole path works without a unit), a mount table over temporary folders, and a stick template that one real run made.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Router } from '../../ui/http/router.ts';
import { findeSticks } from '../stick.ts';
import { planeLauf, stickLauf } from '../export_main.ts';
import { planen, schreibePlan } from '../plan.ts';
import { liesManifest } from '../manifest.ts';
import { VORGABE_OPTIONEN } from '../assignment.ts';
import { schreibeMarke } from '../stick.ts';

export const GIB = 1024 ** 3;
export const STICK_INFO = { frei: 10 * GIB, grenze_bytes: 4 * GIB - 1 };

/** A scratch area below the temp folder; `raeume()` removes it. */
export function werkstatt(praefix) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), praefix));
  let n = 0;
  return {
    wurzel,
    neuerOrdner: (name = 'o') => { const p = path.join(wurzel, `${name}-${++n}`); fs.mkdirSync(p, { recursive: true }); return p; },
    raeume: () => fs.rmSync(wurzel, { recursive: true, force: true }),
  };
}

/** The mount table of the given folders as `findeSticks` reads it (vfat, read-write, a large cluster count); the folders stand for the mounts. */
export function mountTabelle(ordner, o = {}) {
  const liste = typeof ordner === 'function' ? ordner : () => ordner;
  return () => {
    const text = liste().map((m, i) => {
      const optionen = o.nurLesen?.includes(m) ? 'ro,relatime' : 'rw,relatime';
      return `${100 + i} 29 8:${17 + i} / ${m} ${optionen} shared:1 - ${o.typ?.[m] ?? 'vfat'} /dev/test${i} ${optionen.startsWith('ro') ? 'ro' : 'rw'}`;
    }).join('\n');
    return findeSticks({ mountinfo: text, statvfs: () => ({ bloecke: 1_000_000, frei: 900_000, groesse: 4096 }), wurzeln: [`${os.tmpdir()}/`] });
  };
}

/** A fake request: a JSON body (or none), headers, the method and the path. */
function fakeAnfrage(methode, pfad, body, kopf) {
  const q = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  q.method = methode;
  q.url = pfad;
  q.headers = { 'content-type': 'application/json', ...kopf };
  return q;
}

function fakeAntwort() {
  const a = { code: 0, kopf: {}, text: '', fertig: null };
  a.fertig = new Promise((ok) => { a.ok = ok; });
  a.writeHead = (code, kopf) => { a.code = code; a.kopf = kopf ?? {}; };
  a.end = (t) => { a.text = String(t ?? ''); a.ok(); };
  return a;
}

/** The server context of an area: Stop Cypher and the source of the request are switches of the test. */
export function fakeKontext(zustand = {}) {
  const z = { quelle: 'andreas', ki: false, log: [], ...zustand };
  return {
    z,
    ctx: {
      sende: () => 0, warteQuittung: async () => null, quelle: () => z.quelle, kiGestoppt: () => z.ki, verteile: () => {},
      log: (zeile) => { z.log.push(zeile); },
    },
  };
}

/** Registers the area on a router and returns `ruf(methode, pfad, body?, kopf?)` which answers `{ code, j }` like the server would. */
export function mitRouter(bereich) {
  const router = new Router();
  router.melde(bereich);
  async function ruf(methode, pfad, body, kopf = {}) {
    const [rein] = pfad.split('?');
    const route = router.finde(methode, rein);
    if (route === null) return { code: 0, j: null, route: null };
    const q = fakeAnfrage(methode, pfad, body, kopf);
    const a = fakeAntwort();
    await route.handler(q, a, new URL(pfad, 'http://127.0.0.1'));
    await a.fertig;
    let j = null;
    try { j = JSON.parse(a.text); } catch { /* not JSON */ }
    return { code: a.code, j, route };
  }
  return { router, ruf };
}

/**
 * The seam to systemd that does the work in this process: `start` runs the plan or the run of the unit with the arguments the area built (the same
 * `planeLauf` and `stickLauf` the process entry calls) and appends the JSON the process would print to the `StandardOutput=append:` property; `aktiv` is
 * true while that work runs; `stopp` aborts it like a SIGTERM.
 */
export class ProzessNaht {
  constructor(z, o = {}) {
    this.z = z;
    this.stickInfo = o.stickInfo ?? STICK_INFO;
    this.starts = [];
    this.stopps = [];
    this.laeufe = new Map();
    this.vorStart = o.vorStart ?? null;
  }
  async start(unit, programm, args, eigenschaften, umgebung, logDatei) {
    this.starts.push({ unit, programm, args, eigenschaften, umgebung, logDatei });
    const aus = eigenschaften.find((p) => p.startsWith('StandardOutput=append:'))?.slice('StandardOutput=append:'.length);
    const i = args.findIndex((a) => a.endsWith('export_main.ts'));
    const rest = args.slice(i + 1);
    const ac = new AbortController();
    const eintrag = { ac, fertig: false, arbeit: null };
    eintrag.arbeit = (async () => {
      if (this.vorStart) await this.vorStart(unit, rest, ac.signal);
      let ausgabe;
      try {
        ausgabe = rest.includes('--lauf') ? await stickLauf(rest, this.z, { abbruch: ac.signal }) : await planeLauf(rest, this.z, () => this.stickInfo);
      } catch (e) {
        if (e?.name !== 'CdjFehler') throw e;
        ausgabe = { fehler: { grund: e.code, text: e.detail ? `${e.message}: ${e.detail}` : e.message } };
      }
      if (aus) fs.appendFileSync(aus, `${JSON.stringify(ausgabe, null, 2)}\n`);
    })().finally(() => { eintrag.fertig = true; });
    this.laeufe.set(unit, eintrag);
  }
  async aktiv(unit) { const e = this.laeufe.get(unit); return e !== undefined && !e.fertig; }
  async stopp(unit) { this.stopps.push(unit); this.laeufe.get(unit)?.ac.abort('abgebrochen'); }
  /** Waits until every started piece of work has ended. */
  async warte() { await Promise.all([...this.laeufe.values()].map((e) => e.arbeit)); }
}

/**
 * A seam that starts nothing real: a unit is active from `start` until `beende(unit, ausgabe)` writes what the process would have printed. Used where
 * the test steers the end of a run (music begins while it runs).
 */
export class AttrappeNaht {
  constructor() { this.starts = []; this.stopps = []; this.aktive = new Set(); this.ausgabeDatei = new Map(); }
  async start(unit, programm, args, eigenschaften) {
    this.starts.push({ unit, programm, args, eigenschaften });
    this.aktive.add(unit);
    const aus = eigenschaften.find((p) => p.startsWith('StandardOutput=append:'))?.slice('StandardOutput=append:'.length);
    if (aus) this.ausgabeDatei.set(unit, aus);
  }
  async aktiv(unit) { return this.aktive.has(unit); }
  async stopp(unit) { this.stopps.push(unit); }
  beende(unit, ausgabe) {
    const aus = this.ausgabeDatei.get(unit);
    if (aus && ausgabe !== undefined) fs.appendFileSync(aus, `${JSON.stringify(ausgabe)}\n`);
    this.aktive.delete(unit);
  }
}

/** Waits (polling) until `f()` answers something truthy; fails after `ms` milliseconds. */
export async function bis(f, ms = 20000, schritt = 15) {
  const ende = Date.now() + ms;
  for (;;) {
    const r = await f();
    if (r) return r;
    if (Date.now() > ende) throw new Error('timeout while waiting');
    await new Promise((ok) => setTimeout(ok, schritt));
  }
}

/** The source seam wrapped so that every call of a member that touches the audio file or its derived data is counted. */
export function zaehlend(z) {
  const aufrufe = {};
  const proxy = new Proxy(z, {
    get(ziel, name) {
      const wert = ziel[name];
      if (typeof wert !== 'function') return wert;
      return (...args) => { aufrufe[String(name)] = (aufrufe[String(name)] ?? 0) + 1; return wert.apply(ziel, args); };
    },
  });
  return { z: proxy, aufrufe };
}

/** The members that read an audio file or data derived from one; the page server process must never call them. */
export const AUDIO_MITGLIEDER = ['datei', 'welleLesen', 'welleRechnen', 'probe', 'cover', 'cueDatei', 'deckHotcues', 'inhalt', 'katalogMid'];

/**
 * One real run of the generated fixture into a stick folder named `id`, then the folder is the template that tests copy: it holds a database, the
 * files and the manifest copy. Returns the folder.
 */
export async function bauTemplate(w, z, id, shas) {
  const wurzel = w.neuerOrdner('template');
  const reg = w.neuerOrdner('reg-template');
  const { Register } = await import('../assignment.ts');
  new Register(reg).benenne(id, 'Template', 0);
  schreibeMarke(wurzel, { tool: 'cypher-dj-cdj', format: 1, id, name: 'Template', tool_version: null, plan_hash: null });
  const plan = await planen({
    stickId: id, wurzel, z, manifest: liesManifest(reg, id, wurzel),
    wunsch: { saetze: [], listen: [], shas, optionen: { ...VORGABE_OPTIONEN }, rev: 0 }, stick: STICK_INFO,
  });
  schreibePlan(reg, plan);
  const bericht = await stickLauf(['--lauf', '--stick', id, '--plan', plan.id, '--register', reg, '--ordner', wurzel], z);
  if (bericht.ende !== 'fertig') throw new Error(`the template run ended with ${bericht.ende}`);
  return wurzel;
}
