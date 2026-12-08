// Fake loopback test server for the /sendung tests: `node sendung_mock_testserver.mjs --ordner <dir>`.
// The two passwords are fixed here and repeated in sendung_run.test.mjs, which checks that they never leave the area.
// Does what djk/sendung/testserver/start.ts does without Icecast: two 0600 password files, one JSON line on stdout, then it waits for SIGTERM.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { parseArgs } from 'node:util';

const QUELLE_PW = 'Quelle-Geheim-4410';
const ADMIN_PW = 'Admin-Geheim-9902';

const { values } = parseArgs({ options: { ordner: { type: 'string' } } });
fs.mkdirSync(values.ordner, { recursive: true, mode: 0o700 });
const quelle = path.join(values.ordner, 'quelle-passwort.txt');
fs.writeFileSync(quelle, `${QUELLE_PW}\n`, { mode: 0o600 });
fs.writeFileSync(path.join(values.ordner, 'admin-passwort.txt'), `${ADMIN_PW}\n`, { mode: 0o600 });
const server = net.createServer().listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  process.stdout.write(`${JSON.stringify({ port, quelle_passwort_datei: quelle, hoeren: `http://127.0.0.1:${port}/test.mp3` })}\n`);
});
process.on('SIGTERM', () => { server.close(); process.exit(0); });
