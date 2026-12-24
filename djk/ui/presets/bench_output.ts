// The output the listener chose last on the listening bench (its HEADPHONES and SPEAKERS keys): <user presets folder>/bench_output.json, {"output": "lautsprecher"}.
// Without it every opening went back to the headphones, and a studio that listens on speakers opened a silent bench. A missing or damaged file means
// "nothing chosen yet"; it is never an error.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../atomar.ts';
import type { AusgangName } from '../hoerbank_output.ts';

export interface OutputMemory { read(): AusgangName | null; write(output: AusgangName | null): void }

export function benchOutputFile(folder: string): OutputMemory {
  const file = path.join(folder, 'bench_output.json');
  let known: AusgangName | null | undefined;
  return {
    read() {
      if (known !== undefined) return known;
      let x: unknown;
      try { x = (JSON.parse(fs.readFileSync(file, 'utf8')) as { output?: unknown } | null)?.output; } catch { x = null; }
      return (known = x === 'kopfhoerer' || x === 'lautsprecher' ? x : null);
    },
    write(output) {
      known = output;
      fs.mkdirSync(folder, { recursive: true });
      schreibeAtomar(file, JSON.stringify({ output }) + '\n', { aufraeumen: true });
    },
  };
}
