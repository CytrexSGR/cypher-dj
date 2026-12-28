// The audio block size the page and its helpers assume (start/quantum.sh): what the running studio of this instance was
// started with (start.env QUANTUM=; without that line it is a studio from an older djk-start, at 256), else the setting
// CYPHERDJ_QUANTUM, else 256. djk-start refuses other values; here they fall back to the default.
import fs from 'node:fs';
import path from 'node:path';

export const QUANTUM_DEFAULT = 256;
const QUANTA = new Set([128, 256, 512, 1024]);

export function studioQuantum(env: NodeJS.ProcessEnv = process.env, instanz?: string): number {
  const inst = instanz ?? env.CYPHERDJ_INSTANZ ?? '';
  const run = env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`;
  try {
    const stand = fs.readFileSync(path.join(run, `cypherdj${inst ? `-${inst}` : ''}`, 'start.env'), 'utf8');
    return Number(/^QUANTUM=(\d+)$/m.exec(stand)?.[1] ?? 256);
  } catch { /* no running studio: the setting */ }
  const q = Number(env.CYPHERDJ_QUANTUM ?? QUANTUM_DEFAULT);
  return QUANTA.has(q) ? q : QUANTUM_DEFAULT;
}
