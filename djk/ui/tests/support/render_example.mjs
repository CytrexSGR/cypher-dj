// The offline renderer of the Baukasten crate (modular_dsp/examples/render.rs) for page tests that play a graph without the core.
// A binary left in the cargo target folder by an earlier checkout is stale (the runner keeps that folder between jobs: run 396 rendered a 32-voice graph with a
// build from before the example learnt 32 voices and failed with `graph invalid: Stimmen(32)`), so the example is built here, once per process; cargo does nothing
// when it is current. Without a usable cargo an existing binary is still used. The caller skips when the file is missing (message: `fehlt`).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const INSTRUMENTE = path.join(import.meta.dirname, '..', '..', '..', 'instruments');
export const fehlt = (pfad) => `no render binary at ${pfad} and cargo could not build it (set CYPHERDJ_RENDER)`;

let gebaut = null;   // the path once built, per process

/** Path of the release example `render`, built if cargo can; `CYPHERDJ_RENDER` wins and is used as it is. */
export function baukastenRender() {
  if (process.env.CYPHERDJ_RENDER) return process.env.CYPHERDJ_RENDER;
  const pfad = path.join(process.env.CARGO_TARGET_DIR || path.join(INSTRUMENTE, 'target'), 'release', 'examples', 'render');
  if (gebaut === pfad) return pfad;
  const r = spawnSync('cargo', ['build', '--release', '--offline', '-p', 'baukasten_dsp', '--example', 'render'],
    { cwd: INSTRUMENTE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, CARGO_NET_OFFLINE: 'true' } });
  if (r.status === 0 && fs.existsSync(pfad)) { gebaut = pfad; return pfad; }
  // No cargo at all (ENOENT): a machine without the toolchain uses an existing binary as it is, a missing one makes the caller skip.
  if (r.error && r.error.code === 'ENOENT') return pfad;
  // cargo ran and failed: never fall back to a binary of unknown age without saying so (run 399 rendered with a stale one and showed only its symptom).
  const grund = r.error ? String(r.error) : `exit ${r.status}${r.signal ? ' signal ' + r.signal : ''}`;
  throw new Error(`render example: cargo build failed (${grund}) in ${INSTRUMENTE}\n${String(r.stderr || '').slice(-3000)}`);
}
