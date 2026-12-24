// Fake sender program for the /sendung tests: `node sendung_mock_sender.mjs --shm <dir> [--modus live|scheitern]`.
// live: writes a state file that shows every target of the start file live, reads the control file and ends cleanly on a stop request.
// scheitern: writes a final state with a refusal and exits 1 at once (a sender whose target was refused).
// beendet: runs like live, then ends by itself after 700 ms with a final state that names `sendung_studio_fehlt` (the sender gave up).
// teilausfall: runs like live, but the first target has failed; the others go on.
// `--abbrueche <n>` shows n dropouts on every target. It never holds or prints a password.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { shm: { type: 'string' }, modus: { type: 'string', default: 'live' }, abbrueche: { type: 'string', default: '0' } } });
const shm = values.shm;
const datei = (n) => path.join(shm, n);
const lies = (n) => { try { return JSON.parse(fs.readFileSync(datei(n), 'utf8')); } catch { return null; } };
const namen = lies('start.json')?.ziele ?? [];
const seit = new Date().toISOString();
const abbrueche = Number(values.abbrueche);
const ziele = Object.fromEntries(namen.map((n) => [n, { zustand: 'live', seit, abbrueche, abbruch_zeiten: [], titel_moeglich: false }]));
const stand = (laeuft, beendet) => {
  const s = { version: 1, laeuft, seit, aktualisiert_ms: Date.now(), abgriff: { zustand: 'liest', luecken: 0, spruenge: 0 }, encoder: [], ziele };
  if (beendet) s.beendet = beendet;
  fs.writeFileSync(`${datei('stand.json')}.tmp`, JSON.stringify(s));
  fs.renameSync(`${datei('stand.json')}.tmp`, datei('stand.json'));
};
const umgebung = Object.keys(process.env).filter((k) => k.startsWith('CYPHERDJ_'));
fs.writeFileSync(datei('fake_sender_aufruf.json'), JSON.stringify({ argv: process.argv.slice(2), env: umgebung }));

if (values.modus === 'scheitern') {
  stand(false, { grund: 'quelle_anmeldung_abgelehnt', detail: namen[0], um: new Date().toISOString() });
  process.stderr.write('sender: quelle_anmeldung_abgelehnt\n');
  process.exit(1);
}
if (values.modus === 'teilausfall') ziele[namen[0]].zustand = 'failed';
stand(true);
if (values.modus === 'beendet') {
  setTimeout(() => {
    stand(false, { grund: 'sendung_studio_fehlt', detail: 'the studio did not come back', um: new Date().toISOString() });
    process.exit(0);
  }, 700);
}
let ende = false;
const beende = () => { if (ende) return; ende = true; stand(false); process.exit(0); };
process.on('SIGTERM', beende);
setInterval(() => {
  const s = lies('steuer.json');
  if (s?.stopp === true) return beende();
  for (const n of s?.stopp_ziele ?? []) if (ziele[n]) ziele[n].zustand = 'idle';
  if (Object.values(ziele).every((z) => z.zustand === 'idle' || z.zustand === 'failed')) return beende();
  stand(true);
}, 50);
