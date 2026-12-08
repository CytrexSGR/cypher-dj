// Helpers of the run tests (plan task 20): a named stick folder with its registry, plans on the generated fixture, tree snapshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { planen } from '../plan.ts';
import { liesManifest } from '../manifest.ts';
import { Register, VORGABE_OPTIONEN } from '../assignment.ts';
import { schreibeMarke } from '../stick.ts';

export const STICK = 'stick-lauf';
export const GIB = 1024 ** 3;

/** A scratch area: `neuerOrdner(name)` makes a folder below it; remove it with `raeume()` (call from test.after). */
export function werkstatt(praefix) {
  const wurzel = fs.mkdtempSync(path.join(os.tmpdir(), praefix));
  let n = 0;
  return {
    wurzel,
    neuerOrdner: (name = 'o') => { const p = path.join(wurzel, `${name}-${++n}`); fs.mkdirSync(p, { recursive: true }); return p; },
    raeume: () => fs.rmSync(wurzel, { recursive: true, force: true }),
  };
}

/** A stick folder with our marker (named, id `STICK`) and a registry that knows it. */
export function neuerStick(w) {
  const wurzel = w.neuerOrdner('stick');
  const reg = w.neuerOrdner('reg');
  new Register(reg).benenne(STICK, 'Run test stick', 0);
  schreibeMarke(wurzel, { tool: 'cypher-dj-cdj', format: 1, id: STICK, name: 'Run test stick', tool_version: null, plan_hash: null });
  return { wurzel, reg };
}

/** Plans the given tracks (by sha) for the stick as it is now. `o.optionen` overrides the default options. */
export function plane(z, st, shas, o = {}) {
  return planen({
    stickId: STICK, wurzel: st.wurzel, z, manifest: liesManifest(st.reg, STICK, st.wurzel),
    wunsch: { saetze: [], listen: o.listen ?? [], shas, optionen: { ...VORGABE_OPTIONEN, ...o.optionen }, rev: 0 },
    stick: { frei: 10 * GIB, grenze_bytes: 4 * GIB - 1 },
  });
}

/** The run context for a stick; `o` overrides. */
export const kontext = (z, st, o = {}) => ({ z, wurzel: st.wurzel, register: st.reg, datum: '2026-01-02', ...o });

export const keinAbbruch = () => new AbortController().signal;

/** Every file below `wurzel` as a map relative path -> bytes (folders are not listed). */
export function baum(wurzel) {
  const aus = new Map();
  const geh = (rel) => {
    for (const e of fs.readdirSync(path.join(wurzel, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) geh(r); else aus.set(r, fs.readFileSync(path.join(wurzel, r)));
    }
  };
  geh('');
  return aus;
}

/** Fails with a readable message when two trees differ in a name or in a byte. */
export function gleicheBaeume(assert, a, b, was) {
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), `${was}: file names`);
  for (const [k, v] of a) assert.ok(v.equals(b.get(k)), `${was}: bytes of ${k}`);
}

/** All folders below `wurzel`, relative (to see that empty folders of removed tracks are gone). */
export function ordnerListe(wurzel) {
  return fs.readdirSync(wurzel, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory())
    .map((e) => path.relative(wurzel, path.join(e.parentPath, e.name))).sort();
}
