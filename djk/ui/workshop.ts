// The user's workshop as the page server sees it: the same rules as djk/ablage/workshop.py. The interpreter of a preparation, stems or content
// job is looked up when the job starts, so a workshop set up with `cypher-dj workshop` works at once, without a restart of the page.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { festerPfad, REPO } from './paths.ts';
import { pythonVorgabe } from './server_kopf.ts';

const MODULES = ['torch', 'torchaudio', 'beat_this', 'essentia'];   // what the analysis imports and the package does not ship
const PROBE = 'import importlib.util,sys\nsys.exit(0 if all(importlib.util.find_spec(m) for m in sys.argv[1:]) else 1)';

/** The interpreter of the user's workshop when it is complete (marker `ready`, packages of its own Python version), else null. */
export function userWorkshopPython(env: NodeJS.ProcessEnv = process.env): string | null {
  const folder = env.CYPHERDJ_WORKSHOP || festerPfad('workshop');
  const venv = path.join(folder, 'venv'), py = path.join(venv, 'bin', 'python');
  if (!fs.existsSync(path.join(folder, 'ready')) || !fs.existsSync(py)) return null;
  // a venv keeps its packages under lib/python<X.Y>: after a system upgrade its python link points at a newer interpreter that sees none
  const minor = /^python(\d+\.\d+)$/.exec(path.basename(fs.realpathSync(py)));
  return !minor || fs.existsSync(path.join(venv, 'lib', `python${minor[1]}`)) ? py : null;
}

/** CYPHERDJ_PYTHON, else the workshop next to the code, else the user's workshop; null when none of them is there. */
function jobPythonFound(repo: string, env: NodeJS.ProcessEnv): string | null {
  const own = [env.CYPHERDJ_PYTHON, path.join(repo, 'djk', 'workshop', '.venv', 'bin', 'python')];
  return own.find((p) => p !== undefined && p !== '' && fs.existsSync(p)) ?? userWorkshopPython(env);
}

/** The interpreter of a preparation, stems or content job: the three above, and after them the order of pythonVorgabe. */
export function jobPython(repo: string = REPO, env: NodeJS.ProcessEnv = process.env): string {
  return jobPythonFound(repo, env) ?? pythonVorgabe(repo, env);
}

/** True when preparing a track would die on an import: no workshop, and the interpreter used without one cannot find the modules. */
export function workshopMissing(repo: string = REPO, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (jobPythonFound(repo, env) !== null) return Promise.resolve(false);
  return new Promise((ok) => {
    execFile(pythonVorgabe(repo, env), ['-c', PROBE, ...MODULES], { cwd: '/', timeout: 30_000 }, (e) => ok(e !== null));
  });
}

/** `o` with a `python` that is looked up each time it is read: the job classes read it when they start a child. */
export function withJobPython<T extends object>(o: T, python: () => string): T & { python: string } {
  return Object.defineProperty(o, 'python', { get: python, enumerable: true, configurable: true }) as T & { python: string };
}
