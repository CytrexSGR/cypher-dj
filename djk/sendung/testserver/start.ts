// CLI of the loopback test server (journey D of the live-streaming spec: listen without any server).
//   node start.ts --ordner <dir> [--mount /test.mp3] [--cache <dir>]
// Prints one JSON line `{ port, quelle_passwort_datei, hoeren }` once the server answers and runs until SIGTERM or SIGINT.
// The generated passwords go to 0600 files in `--ordner`; nothing secret is printed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { icecastCache, starteIcecast } from './icecast.ts';

const { values } = parseArgs({ options: { ordner: { type: 'string' }, mount: { type: 'string', default: '/test.mp3' }, cache: { type: 'string' } } });
if (!values.ordner) {
  process.stderr.write('usage: node start.ts --ordner <dir> [--mount /test.mp3] [--cache <dir>]\n');
  process.exit(2);
}
const ordner = path.resolve(values.ordner);
const mount = values.mount!.startsWith('/') ? values.mount! : `/${values.mount!}`;

function schreibeGeheim(name: string): { datei: string; wert: string } {
  const datei = path.join(ordner, name);
  const wert = crypto.randomBytes(18).toString('hex');
  fs.writeFileSync(datei, `${wert}\n`, { mode: 0o600 });
  fs.chmodSync(datei, 0o600);
  return { datei, wert };
}

fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
const quelle = schreibeGeheim('quelle-passwort.txt');
const admin = schreibeGeheim('admin-passwort.txt');
let server;
try {
  server = await starteIcecast({ cache: values.cache ?? icecastCache(), ordner, quellPasswort: quelle.wert, adminPasswort: admin.wert });
} catch (e) {
  process.stderr.write(`test server did not start: ${(e as Error).message.split(quelle.wert).join('***').split(admin.wert).join('***')}\n`);
  process.exit(1);
}
process.stdout.write(`${JSON.stringify({ port: server.port, quelle_passwort_datei: quelle.datei, hoeren: `http://127.0.0.1:${server.port}${mount}` })}\n`);

let beende = false;
const halt = (): void => { beende = true; void server.stopp().then(() => process.exit(0)); };
process.on('SIGTERM', halt);
process.on('SIGINT', halt);
void server.ende.then(() => { if (!beende) { process.stderr.write('Icecast ended unexpectedly\n'); process.exit(1); } });
