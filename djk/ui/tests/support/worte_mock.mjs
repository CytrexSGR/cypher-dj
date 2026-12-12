// A stand-in for `python -m werkstatt.worte` with the words of the test: it is copied next to `worte.json` (the words {wort, start, ende, p?}) and `modus`
// (ok | gpu). Same arguments and one JSON line on stdout as the real run; every start is logged to `starts.log` beside the script.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const hier = path.dirname(new URL(import.meta.url).pathname);
const a = process.argv.slice(2);
const wert = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
const quelle = wert('--quelle'), aus = wert('--aus');
fs.appendFileSync(path.join(hier, 'starts.log'), `${process.pid} ${quelle}\n`);
const modus = (() => { try { return fs.readFileSync(path.join(hier, 'modus'), 'utf8').trim(); } catch { return 'ok'; } })();
if (modus === 'gpu') { process.stdout.write(JSON.stringify({ status: 'fehler', grund: 'gpu_belegt', text: 'free GPU memory 1200 MB' }) + '\n'); process.exit(1); }
const sha = crypto.createHash('sha256').update(fs.readFileSync(quelle)).digest('hex');
const eingabe = JSON.parse(fs.readFileSync(path.join(hier, 'worte.json'), 'utf8'));
const woerter = eingabe.map((x) => ({ wort: x.wort, start: x.start, ende: x.ende, p: x.p ?? 0.95, db: -15, zweifel: false, region: 0 }));
const regionen = [{ nr: 0, start: woerter[0].start, ende: woerter[woerter.length - 1].ende, spitze_db: -14, text: woerter.map((x) => x.wort).join(' '), von: 0, bis: woerter.length }];
const doc = { schema: 1, art: 'worte', quelle: { pfad: quelle, sha256: sha, dauer_s: 3, sr: 48000 }, modell: 'large-v3', rechner: 'cuda/float16', sprache: wert('--sprache') ?? 'en', sprache_p: 0.97,
  regel: { zweifel: 'p<0.70 und db<-23' }, erstellt: '2026-12-01T12:00:00Z', sekunden: 2.0, woerter, regionen };
fs.writeFileSync(aus + '.tmp', JSON.stringify(doc)); fs.renameSync(aus + '.tmp', aus);
process.stdout.write(JSON.stringify({ status: 'ok', woerter: woerter.length, zweifel: 0, regionen: 1, sprache: doc.sprache, sekunden: 2.0 }) + '\n');
