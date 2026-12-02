#!/usr/bin/env node
// Stand-in of `python -m werkstatt.stems` for tests that need a finished stem run without torch or a GPU. It obeys --f0, --f1 and --aus,
// writes one raw float32 stereo file per stem (a different constant per stem, so the WAVs differ and so do their sha256) and answers with
// the one result line of the real job. Wrapped by `attrappeProgramm()`, because the run starts `<python> -m werkstatt.stems ...`.
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const wert = (n) => argv[argv.indexOf(n) + 1];
const n = Number(wert('--f1')) - Number(wert('--f0'));
const aus = wert('--aus');
const namen = ['drums', 'bass', 'other', 'vocals'];
fs.mkdirSync(aus, { recursive: true });
namen.forEach((s, i) => fs.writeFileSync(path.join(aus, `${s}.f32`), Buffer.from(new Float32Array(n * 2).fill(0.01 * (i + 1)).buffer)));
process.stdout.write(JSON.stringify({ status: 'ok', frames: n, stems: namen, verworfen: [], rest_db: -60 }) + '\n');
