// A core without continuation restarts at generation 0 and sends only /k/willkommen (no /e/neustart). Every consumer of the generation must still
// see another core life: the shared KernLeben (sample falls, versions differ) feeds server.ts, proj/state.ts, live/bewegung.ts, live/seq.ts and stream.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KernLeben } from '../public/core_leben.js';
import { KernLeben as KernLebenTs } from '../areas/live/core_leben.ts';
import { KernLage } from '../areas/proj/state.ts';
import { bewegungBereich, BewegungsBuch } from '../areas/live/bewegung.ts';
import { SeqBereich } from '../areas/live/seq.ts';
import { warte, stapel } from './server_test_help.mjs';

const gruss = (sample, extra = {}) => ({ generation: 0, sample, kern_version: 'k1', protokoll: 'p1', ...extra });

test('KernLeben: one implementation for page and server; the first hello proves nothing, a falling sample or other version does', () => {
  assert.equal(KernLebenTs, KernLeben);
  const l = new KernLeben();
  assert.equal(l.willkommen(gruss(1000)), false);
  assert.equal(l.willkommen(gruss(2000)), false);
  assert.equal(l.willkommen(gruss(50)), true, 'sample fell');
  assert.equal(l.willkommen(gruss(60, { kern_version: 'k2' })), true, 'version changed');
});

test('KernLage: generation 0 again (sample falls) forgets the old core, a keep-alive hello does not', () => {
  const l = new KernLage();
  l.nimm('/k/willkommen', gruss(1000));
  l.nimm('/zustand/deck', { deck: 1, status: 2 });
  l.nimm('/e/regler', { pfad: 'erz/2/fader', wert: -12, halter: 'mensch', sample: 0n, beat: 0 });
  l.nimm('/k/willkommen', gruss(1500));
  assert.equal(l.decks.size, 1, 'keep-alive: nothing forgotten');
  l.nimm('/k/willkommen', gruss(20));
  assert.equal(l.decks.size, 0);
  assert.equal(l.regler.size, 0);
});

test('bewegung: generation 0 again opens a replay window, so the replayed controls are no moves', () => {
  let jetzt = 10_000;
  const buch = new BewegungsBuch(0);
  const b = bewegungBereich({}, { buch, jetzt: () => jetzt, bpm: () => 128, proTakt: () => 4, stroeme: () => [] });
  const quelle = (k) => buch.letzte(k).quelle;
  b.ereignis('/k/willkommen', gruss(1000));
  jetzt = 60_000;   // the replay of the first hello is long over
  b.ereignis('/k/willkommen', gruss(1100));   // keep-alive: no window
  b.ereignis('/e/regler', { pfad: 'erz/8/bk/1', wert: 0.3 });
  assert.equal(quelle('erz/8'), 'regler');
  jetzt = 120_000;
  b.ereignis('/k/willkommen', gruss(10));   // restart without continuation: the kern replays its controls
  b.ereignis('/e/regler', { pfad: 'erz/9/bk/1', wert: 0.3 });
  assert.equal(quelle('erz/9'), 'seit_start', 'replayed control is no move');
});

test('SeqBereich: generation 0 again ends the waiting scene launch', () => {
  const seq = new SeqBereich({ verteile() {}, kiGestoppt: () => false }, { offen: () => null });
  seq.ereignis('/k/willkommen', gruss(1000));
  seq.wartet = { slot: 1, ziel_beat: 8, marke: seq.marke, quelle: 'mensch' };
  seq.ereignis('/k/willkommen', gruss(1100));
  assert.notEqual(seq.wartet, null, 'keep-alive: still waiting');
  seq.ereignis('/k/willkommen', gruss(5));
  assert.equal(seq.wartet, null);
});

test('server: generation 0 again counts as a restart without continuation (state cleared, restore skipped)', async (t) => {
  const { o, log } = await stapel(t);
  const hallo = (sample) => ({ adresse: '/k/willkommen', felder: { vertrag: 1, generation: 0, sample, beat: 0, bpm: 128, version: 'x' } });
  o.vomKern(hallo(10 ** 12));
  o.vomKern({ adresse: '/e/regler', felder: { pfad: 'erz/1/fader', wert: -3, halter: 'frei', deck: 0 } });
  o.vomKern(hallo(10 ** 12 + 1000));
  await warte(100);
  assert.equal(log.some((z) => z.typ === 'wiederherstellung_uebersprungen'), false, 'keep-alive hello: nothing happens');
  assert.equal(o.stand.regler['erz/1/fader'], -3);
  o.vomKern(hallo(500));
  await warte(100);
  assert.ok(log.some((z) => z.typ === 'wiederherstellung_uebersprungen' && z.grund === 'gebremster_start'));
  assert.deepEqual(o.stand.regler, {}, 'the old kern values are gone');
});

test('stream.js: the REC button ends on a hello that proves another kern life (generation 0 again sends no /e/neustart)', () => {
  const q = fs.readFileSync(new URL('../public/stream.js', import.meta.url), 'utf8');
  assert.match(q, /import \{ KernLeben \} from '\.\/kern_leben\.js'/);
  assert.match(q, /case '\/k\/willkommen': if \(kernLeben\.willkommen\(f\)\) recEnde\(\); break;/);
});
