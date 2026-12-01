// The stand-in for `python -m werkstatt.worte` in the vox route test: the same arguments, one JSON line on stdout, the transcript written to --aus.
// The mode comes from the file `modus` next to this script (ok | schlaf | gpu | schweigt), the log line per start goes to `starts.log` there.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const hier = path.dirname(new URL(import.meta.url).pathname);
const a = process.argv.slice(2);
const wert = (k) => { const i = a.indexOf(k); return i < 0 ? undefined : a[i + 1]; };
const quelle = wert('--quelle'), aus = wert('--aus');
fs.appendFileSync(path.join(hier, 'starts.log'), `${process.pid} ${a.join(' ')}\n`);
const modus = (() => { try { return fs.readFileSync(path.join(hier, 'modus'), 'utf8').trim(); } catch { return 'ok'; } })();
const sprich = (z) => { process.stdout.write(JSON.stringify(z) + '\n'); };
if (modus === 'gpu') { sprich({ status: 'fehler', grund: 'gpu_belegt', text: 'free GPU memory 1200 MB' }); process.exit(1); }
if (modus === 'schweigt') { process.stderr.write('Traceback: boom\n'); process.exit(3); }
if (modus === 'schlaf') { process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); }
else {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(quelle)).digest('hex');
  const w = (wort, start, ende, p, db, region) => ({ wort, start, ende, p, db, zweifel: p < 0.7 && db < -23, region });
  const woerter = [w('hold', 0.5, 0.9, 0.99, -14, 0), w('me', 1.0, 1.4, 0.4, -30, 0), w('through', 2.5, 2.9, 0.95, -15, 1), w('the', 2.9, 3.1, 0.9, -18, 1), w('night', 3.1, 3.5, 0.97, -13, 1)];
  const regionen = [{ nr: 0, start: 0.45, ende: 1.45, spitze_db: -14, text: 'hold me', von: 0, bis: 2 }, { nr: 1, start: 2.45, ende: 3.55, spitze_db: -13, text: 'through the night', von: 2, bis: 5 }];
  const doc = { schema: 1, art: 'worte', quelle: { pfad: quelle, sha256: sha, dauer_s: 6, sr: 48000 }, modell: 'large-v3', rechner: 'cuda/float16', sprache: wert('--sprache') ?? 'en', sprache_p: 0.97,
    regel: { zweifel: 'p<0.70 und db<-23' }, erstellt: '2026-12-01T12:00:00Z', sekunden: 21.4, woerter, regionen };
  fs.writeFileSync(aus + '.tmp', JSON.stringify(doc)); fs.renameSync(aus + '.tmp', aus);
  sprich({ status: 'ok', woerter: woerter.length, zweifel: 1, regionen: 2, sprache: doc.sprache, sekunden: 21.4 });
}
