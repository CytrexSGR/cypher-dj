// STAGE page (public/stage.html): black without music on the master, six scenes, kick and snare from the pattern of the running box, the name of the box,
// the tension of a build, keys with modifiers left to the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteBrowser } from '../check/cdp.mjs';

const OEFF = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const BILDER = process.env.STAGE_BILDER;
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (frage, ms = 8000) => {
  for (const ende = Date.now() + ms; Date.now() < ende; await warte(100)) if (await frage()) return true;
  return false;
};

// a box on place 1: the kick on the first sixteenth of the bar, the snare on beat two, a stopped track full of kicks
const spur = (name, label, muster) => ({ spur_id: name, name, label, zellen: [], werte: {},
  lauf: { muster, ab_beat: 0, wartend: null, durchlauf: 0, aendert: false } });
const STAND = { 1: { typ: 'takt16', raster: 'bar', spuren: [spur('A.1', 'kick', 1), spur('A.2', 'clap', 1), spur('A.3', 'kick', null)],
  lauf: null, fill: 0, kanal: { 1: { mute: false }, 2: { mute: false } } }, 2: null };
const TEXT = 'muster 1  1bar\nspur 1  1bar\nnoten kick 36  1/16  x... .... .... ....\nspur 2  1bar\nnoten clap 39  1/16  .... x... .... ....\n';

test('the stage follows the master level and the box, and draws six scenes', { timeout: 120000 }, async (t) => {
  let db = null, kanal = 'cue', beat = 0, zuletzt = 0;
  const clients = new Set();
  const sende = (a, f) => { for (const c of clients) c.write(`data: ${JSON.stringify({ a, f })}\n\n`); };
  const srv = http.createServer((q, a) => {
    const u = new URL(q.url, 'http://x');
    if (u.pathname === '/strom') {
      a.writeHead(200, { 'content-type': 'text/event-stream' });
      clients.add(a);
      q.on('close', () => clients.delete(a));
      return;
    }
    if (u.pathname === '/maschine/stand') { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(STAND)); return; }
    if (u.pathname === '/maschine/text') { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ text: TEXT })); return; }
    const f = path.join(OEFF, u.pathname);
    if (f.startsWith(OEFF + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      a.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : 'text/html' }); a.end(fs.readFileSync(f));
    } else { a.writeHead(404); a.end(); }
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const uhr = setInterval(() => {
    const jetzt = Date.now(), dt = zuletzt ? jetzt - zuletzt : 0;
    zuletzt = jetzt;
    if (db === null) return;
    beat += dt / 60000 * 140;
    sende('/uhr', { beat, bpm: 140 });
    sende('/pegel', { kanal, spitze_db: db });
  }, 40);
  const b = await starteBrowser();
  t.after(async () => { clearInterval(uhr); await b.zu(); srv.closeAllConnections(); srv.close(); });
  await b.oeffne(`http://127.0.0.1:${srv.address().port}/stage.html`, 30000);
  const probe = () => b.werte('window.stageProbe()');

  db = -6;   // only the headphone cue sounds
  await warte(800);
  assert.equal((await probe()).dunkel, true, 'the cue alone must not light the stage');

  kanal = 'master';
  assert.ok(await bis(async () => !(await probe()).dunkel));
  const a = await probe();
  assert.equal(a.name, 'MACHINE A');
  assert.ok(await bis(async () => (await probe()).beat - a.beat > 10, 30000));
  const e = await probe(), takte = (e.beat - a.beat) / 4;
  // one kick and one snare per bar from the pattern, not one per beat from the clock and nothing from the stopped track
  assert.ok(e.kicks - a.kicks >= 1 && e.kicks - a.kicks <= takte + 1, `kicks ${e.kicks - a.kicks} in ${takte} bars`);
  assert.ok(e.snares - a.snares >= 1 && e.snares - a.snares <= takte + 1, `snares ${e.snares - a.snares} in ${takte} bars`);

  for (let n = 1; n <= 6; n++) {
    await b.taste(String(n), `Digit${n}`);
    await warte(400);
    assert.equal((await probe()).szene, n - 1);
    assert.equal((await probe()).dunkel, false);
    if (BILDER) await b.bild(path.join(BILDER, `scene${n}.png`));
  }
  await b.taste('3', 'Digit3', 2);   // Ctrl+3 is the browser's
  assert.equal((await probe()).szene, 5);

  sende('build_run', { slot: 'deck/1/fx/1', run: { state: 'building', start_beat: beat - 8, drop_beat: beat + 8, gap_beats: 0 }, fired: true });
  assert.ok(await bis(async () => (await probe()).zug > 0.4), 'the build tightens');
  await b.taste('2', 'Digit2');
  await warte(300);
  if (BILDER) await b.bild(path.join(BILDER, 'build.png'));

  STAND[1].kanal[1].mute = true;   // the kick is muted: the box stays dark there, the clock does not step in
  sende('maschine', { platz: 1, rev: 2 });
  await warte(3000);   // the event reads the stand again, the two-second read is the backstop under load
  const m = await probe();
  assert.ok(await bis(async () => (await probe()).beat - m.beat > 5, 30000));
  assert.equal((await probe()).kicks, m.kicks);

  db = null;
  assert.ok(await bis(async () => (await probe()).dunkel), 'still without music');

  // a second STAGE window closes itself while this one is open
  // a real click, so the browser lets the window open
  await b.werte(`document.querySelector('canvas').addEventListener('click', () => { window.zweites = window.open('stage.html', '_blank', 'popup,width=400,height=300'); }, { once: true })`);
  await b.klick('canvas');
  assert.ok(await bis(() => b.werte('!!window.zweites'), 3000), 'the second window opens');
  assert.ok(await bis(() => b.werte('window.zweites.closed'), 20000), 'and closes itself');
});
