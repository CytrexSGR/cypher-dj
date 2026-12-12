// Wave Editor extended, the routes (design docs/wave-editor-design.md §6.2 to §6.5): stretch, pitch and pre-verb as ops of a clip, the spectrogram, and the batch.
// A real project session behind a small http server (tests/support/wave_ext_environment.mjs). Tests that need a program skip when it is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hallRenderPfad, rubberbandPfad } from '../wave/programme.ts';
import { BatchDienst, batchDateiname, batchSchluessel, loeseBatchOp, pruefeBatchOps, wav24Bytes } from '../wave/batch.ts';
import { leseSpektrum } from '../wave/spectrum.ts';
import { tabletVerboten } from '../http/coupling.ts';
import { SR, bereit, lies32, lieseWav, ton } from './support/wave_ext_environment.mjs';
import { db, rauschen, rms, sinus, spitzenFrequenz } from './support/wave_ext_mess.mjs';

const ohneRb = spawnSync(rubberbandPfad(), ['--version']).status === 0 ? false : 'rubberband is not installed';
const ohneHall = fs.existsSync(hallRenderPfad()) ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const HALL = { groesse_ms: 60, decay_s: 2.5, mix: 0.8 };

test('anwenden: dehnen 1.5 gives a 1.5 times longer clip at the same pitch, one undo step, undo is byte exact', { skip: ohneRb }, async (t) => {
  const e = await bereit(t, sinus(2 * SR, 440, 0.5));                          // 2 s = 4 beats
  const vorher = JSON.stringify(e.clip()), rev0 = e.rev();
  const r = await e.ruf('POST', '/wave/anwenden', { rev: rev0, clip_id: e.clip().id, ops: [{ op: 'dehnen', faktor: 1.5 }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.rev, rev0 + 1);
  assert.equal(r.j.frames, 3 * SR, '1.5 x 96000 frames');
  const c = e.clip();
  assert.ok(Math.abs(c.laenge_beats - 6) < 1e-6, `the window follows the material: 3 s are 6 beats, got ${c.laenge_beats}`);
  const wav = lieseWav(c.quelle.pfad_hinweis);
  assert.equal(wav.length / 2, 3 * SR);
  const f = spitzenFrequenz(wav, 50000);
  assert.ok(Math.abs(f - 440) < 1.5, `pitch unchanged: ${f.toFixed(2)} Hz`);
  assert.match(r.j.text, /stretched x1.5/);
  const u = await e.s.umkehr('undo', { rev: e.rev() }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(JSON.stringify(e.clip()), vorher);
});

test('anwenden: tonhoehe +12 doubles the frequency and keeps clip and length; a bad factor is refused', { skip: ohneRb }, async (t) => {
  const e = await bereit(t, sinus(2 * SR, 440, 0.5));
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [{ op: 'tonhoehe', halbtoene: 12 }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const c = e.clip();
  assert.equal(c.laenge_beats, 4);
  const wav = lieseWav(c.quelle.pfad_hinweis);
  assert.equal(wav.length / 2, 2 * SR);
  assert.ok(Math.abs(spitzenFrequenz(wav, 40000) - 880) < 3, 'one octave up');
  const schlecht = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: c.id, ops: [{ op: 'dehnen', faktor: 9 }] });
  assert.deepEqual([schlecht.code, schlecht.j.fehler], [400, 'argument_ungueltig']);
});

/** A quiet floor, then a noise burst (the "word") from `einsatz` frames. */
function wort(frames, einsatz, laenge) {
  const d = rauschen(frames, 0.0001, 7);
  d.set(rauschen(laenge, 0.3, 99), 2 * einsatz);
  return d;
}

test('anwenden: preverb builds up before the onset, and the clip moves back to carry the swell', { skip: ohneHall }, async (t) => {
  const einsatz = 24000;
  const e = await bereit(t, wort(SR, einsatz, SR / 4), 8);                    // 1 s at beat 8, the word starts 0.5 s in
  const op = { op: 'preverb', einsatz, vorlauf_ms: 600, hall: HALL };         // 28800 frames lead, 24000 available: the buffer grows by 4800
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [op] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames, SR + 4800);
  const c = e.clip();
  assert.ok(Math.abs(c.start_beat - 7.8) < 1e-6, `the clip starts 0.1 s (0.2 beat) earlier: ${c.start_beat}`);
  assert.equal(c.offset_s, 0, 'the window now starts at the very start of the swell');
  assert.ok(Math.abs(c.laenge_beats - 2.2) < 1e-6, `and is 0.1 s longer: ${c.laenge_beats}`);
  const wav = lieseWav(c.quelle.pfad_hinweis), nach = einsatz + 4800;
  const gewinn = db(rms(wav, nach - 9600, nach)) - db(rms(wort(SR + 4800, nach, SR / 4), nach - 9600, nach));
  assert.ok(gewinn >= 20, `the 200 ms before the onset are ${gewinn.toFixed(1)} dB over the dry input`);
});

test('anwenden: ersetzen with a preverb keeps the onset on the timeline (append-like) or is refused when the old window cannot be mapped', { skip: ohneHall }, async (t) => {
  const einsatz = 24000, op = { op: 'preverb', einsatz, vorlauf_ms: 600, hall: HALL };
  const e = await bereit(t, wort(SR, einsatz, SR / 4), 8);
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [op], modus: 'ersetzen' });   // the old list is empty: this is an append
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const c = e.clip();
  assert.ok(Math.abs(c.start_beat - 7.8) < 1e-6, `the clip moved back like an append: ${c.start_beat}`);
  assert.ok(Math.abs(c.start_beat + ((einsatz + 4800) / SR - c.offset_s) * 2 - 9) < 1e-6, 'the onset stays at beat 9');
  const z = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: c.id, ops: [{ ...op, vorlauf_ms: 900 }], modus: 'ersetzen' });   // not an extension of [op]
  assert.deepEqual([z.code, z.j.fehler], [422, 'ersetzen_preverb'], JSON.stringify(z.j));
  const k = await bereit(t, wort(SR, einsatz, SR / 4), 0);                     // append-like replace at beat 0 has no room either
  const n = await k.ruf('POST', '/wave/anwenden', { rev: k.rev(), clip_id: k.clip().id, ops: [op], modus: 'ersetzen' });
  assert.deepEqual([n.code, n.j.fehler], [409, 'kein_platz_vorne'], JSON.stringify(n.j));
});

test('anwenden: preverb is refused kein_platz_vorne at beat 0 and changes nothing; a later onset needs no room', { skip: ohneHall }, async (t) => {
  const einsatz = 24000, op = { op: 'preverb', einsatz, vorlauf_ms: 600, hall: HALL };
  const e = await bereit(t, wort(SR, einsatz, SR / 4), 0);
  const vorher = JSON.stringify(e.clip()), rev0 = e.rev();
  const r = await e.ruf('POST', '/wave/anwenden', { rev: rev0, clip_id: e.clip().id, ops: [op] });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_platz_vorne'], JSON.stringify(r.j));
  assert.equal(e.rev(), rev0);
  assert.equal(JSON.stringify(e.clip()), vorher);
  const frueh = await e.ruf('POST', '/wave/anwenden', { rev: rev0, clip_id: e.clip().id, ops: [{ ...op, einsatz: 30000, vorlauf_ms: 600 }] });
  assert.equal(frueh.code, 200, 'onset at 0.625 s: the swell of 0.6 s starts at 25 ms behind the clip start, the clip need not move');
  assert.equal(e.clip().start_beat, 0);
});

test('spektrum: the route answers DJKS v1 for a clip, a range and a size; bad sizes and unknown clips are refused', async (t) => {
  const e = await bereit(t, sinus(SR, 1000, 1));
  const r = await fetch(`${e.url}/wave/spektrum?clip_id=${e.clip().id}&breite=50&hoehe=64`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-djk-format'), 'DJKS-v1');
  const roh = Buffer.from(await r.arrayBuffer()), s = leseSpektrum(roh);
  assert.deepEqual([s.spalten, s.zeilen, s.von, s.bis], [50, 64, 0, SR]);
  const zeile = Math.floor(Math.log(1000 / 20) / Math.log(1000) * 64);
  assert.ok(s.zellen[25 * 64 + zeile] >= 240 && s.zellen[25 * 64 + zeile + 8] < 120, 'the 1 kHz line is in its row');
  const nochmal = Buffer.from(await (await fetch(`${e.url}/wave/spektrum?clip_id=${e.clip().id}&breite=50&hoehe=64`)).arrayBuffer());
  assert.deepEqual(nochmal, roh, 'the second answer (from the cache) is the same');
  const teil = leseSpektrum(Buffer.from(await (await fetch(`${e.url}/wave/spektrum?sha=${e.sha}&von=1000&bis=9000&breite=8&hoehe=16`)).arrayBuffer()));
  assert.deepEqual([teil.spalten, teil.zeilen, teil.von, teil.bis], [8, 16, 1000, 9000]);
  for (const q of ['breite=0', 'breite=5000', 'hoehe=1', 'hoehe=2000', 'breite=abc']) {
    const x = await e.ruf('GET', `/wave/spektrum?clip_id=${e.clip().id}&${q}`);
    assert.deepEqual([x.code, x.j.fehler], [400, 'argument_ungueltig'], q);
  }
  const weg = await e.ruf('GET', '/wave/spektrum?clip_id=gibt-es-nicht');
  assert.deepEqual([weg.code, weg.j.fehler], [404, 'clip_unbekannt']);
  const aus = await e.ruf('GET', `/wave/spektrum?clip_id=${e.clip().id}&von=0&bis=${SR + 1}`);
  assert.deepEqual([aus.code, aus.j.fehler], [422, 'bereich_ausserhalb']);
});

test('the tablet may not read spectra or batches', () => {
  for (const p of ['/wave/spektrum', '/wave/batch', '/wave/batch/b1']) {
    assert.equal(tabletVerboten('GET', p), true, `GET ${p}`);
    assert.equal(tabletVerboten('POST', p), true, `POST ${p}`);
  }
});

// ---- batch --------------------------------------------------------------------------------------------------------------------------------------

test('batch: the chain checks (no ranges, fade by length, trim and preverb refused)', () => {
  assert.equal(pruefeBatchOps([{ op: 'normalisieren', art: 'spitze', ziel: -1 }, { op: 'fade', richtung: 'ein', kurve: 'equal_power', laenge_ms: 20 }, { op: 'dehnen', faktor: 1.5 }]).length, 3);
  for (const [o, grund] of [[{ op: 'trim', bereich: { von: 0, bis: 100 } }, 'op_nicht_im_batch'], [{ op: 'preverb', einsatz: 1, vorlauf_ms: 100, hall: HALL }, 'op_nicht_im_batch'],
    [{ op: 'gain', db: 1, bereich: { von: 0, bis: 10 } }, 'bereich_nicht_erlaubt'], [{ op: 'fade', richtung: 'ein', kurve: 'log' }, 'argument_ungueltig'],
    [{ op: 'fade', richtung: 'ein', kurve: 'log', laenge_ms: 0 }, 'argument_ungueltig'], [{ op: 'fade', bereich: { von: 0, bis: 99 }, richtung: 'ein', kurve: 'log', laenge_ms: 5 }, 'bereich_nicht_erlaubt']]) {
    assert.throws(() => pruefeBatchOps([o]), (e) => e.grund === grund, JSON.stringify(o));
  }
  assert.throws(() => pruefeBatchOps([]), (e) => e.grund === 'argument_ungueltig');
  assert.deepEqual(loeseBatchOp({ op: 'fade', richtung: 'aus', kurve: 'linear', laenge_ms: 10 }, 48000).bereich, { von: 47520, bis: 48000 });
  assert.deepEqual(loeseBatchOp({ op: 'fade', richtung: 'ein', kurve: 'linear', laenge_ms: 5000 }, 1000).bereich, { von: 0, bis: 1000 }, 'a fade longer than the file covers the file');
  assert.notEqual(batchSchluessel('a'.repeat(64), [{ op: 'gain', db: 1 }], 'wav24'), batchSchluessel('a'.repeat(64), [{ op: 'gain', db: 2 }], 'wav24'));
  assert.equal(batchDateiname('../my file?.wav', 'abcd1234'), 'my_file_.wav-abcd1234.wav');
  const w = wav24Bytes(Float32Array.from([0.5, -0.5, 1, -1, 2, -2]));
  assert.equal(w.length, 44 + 6 * 3);
  assert.equal(w.readIntLE(44, 3), Math.round(0.5 * 8388607));
  assert.equal(w.readIntLE(44 + 12, 3), 8388607, 'a sample over full scale is clipped');
});

test('batch: one job at a time, progress counts, a failing file is reported and does not stop the others', async () => {
  const d = new BatchDienst();
  let frei;
  const tor = new Promise((ok) => { frei = ok; });
  const eingang = (name, f) => ({ name, lies: async () => { await tor; if (f) throw new Error('boom'); return { name, sha: name.padEnd(64, '0'), lade: async () => ton(SR, () => 0.25) }; } });
  const ziel = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'djk-batch-'));
  try {
    const s = d.start({ eingaenge: [eingang('a'), eingang('b', true), eingang('c')], ops: [{ op: 'gain', db: -6 }], ziel_ordner: ziel, format: 'wavf32', parallel: 2 });
    assert.equal(s.status, 'laeuft');
    assert.throws(() => d.start({ eingaenge: [eingang('d')], ops: [{ op: 'gain', db: -6 }], ziel_ordner: ziel, format: 'wavf32' }), (e) => e.grund === 'batch_laeuft');
    frei();
    const e = await d.warteAuf(s.id);
    assert.deepEqual([e.status, e.fertig, e.gesamt, e.fehler.length, e.dateien.length], ['fertig', 3, 3, 1, 2]);
    assert.equal(e.fehler[0].quelle, 'b');
    assert.match(e.fehler[0].text, /boom/);
    assert.equal(fs.readdirSync(ziel).length, 2);
    const nach = d.start({ eingaenge: [eingang('d')], ops: [{ op: 'gain', db: -6 }], ziel_ordner: ziel, format: 'wavf32' });
    assert.equal((await d.warteAuf(nach.id)).status, 'fertig', 'the next job starts when the last one is done');
    assert.equal(d.stand('nope'), undefined);
  } finally { fs.rmSync(ziel, { recursive: true, force: true }); }
});

/** Three raw f32 "files" in a source folder of the test project (the route's test decoder reads them raw). */
function quellOrdner(e) {
  const q = path.join(e.d, 'quellen'), ziel = path.join(e.d, 'ziel');
  fs.mkdirSync(q);
  const dateien = { 'eins.wav': sinus(SR, 440, 0.1), 'zwei.wav': sinus(SR / 2, 880, 0.3), 'drei.wav': rauschen(SR / 4, 0.05, 3), 'ignoriert.txt': null };
  for (const [n, x] of Object.entries(dateien)) fs.writeFileSync(path.join(q, n), x ? Buffer.from(x.buffer) : 'nein');
  return { q, ziel };
}
const lesen24 = (p) => { const b = fs.readFileSync(p), n = (b.length - 44) / 3, f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = b.readIntLE(44 + 3 * i, 3) / 8388607; return f; };
const warteBatch = async (e, id) => { for (let i = 0; i < 300; i++) { const x = await e.ruf('GET', `/wave/batch/${id}`); if (x.j.status === 'fertig') return x.j; await new Promise((r) => setTimeout(r, 50)); } throw new Error('batch did not finish'); };

test('batch route: normalise + fade over a folder writes reproducible 24-bit files, a second run skips them', async (t) => {
  const e = await bereit(t);
  const { q, ziel } = quellOrdner(e);
  const ops = [{ op: 'normalisieren', art: 'spitze', ziel: -3 }, { op: 'fade', richtung: 'ein', kurve: 'linear', laenge_ms: 10 }, { op: 'fade', richtung: 'aus', kurve: 'linear', laenge_ms: 10 }];
  const koerper = { quellen: { ordner: q, muster: '*.wav' }, ops, ziel_ordner: ziel, format: 'wav24' };
  const start = await e.ruf('POST', '/wave/batch', koerper);
  assert.equal(start.code, 202, JSON.stringify(start.j));
  assert.equal(start.j.gesamt, 3, 'the .txt file is not a source');
  const fertig = await warteBatch(e, start.j.batch);
  assert.deepEqual([fertig.fertig, fertig.gesamt, fertig.fehler.length, fertig.uebersprungen], [3, 3, 0, 0], JSON.stringify(fertig));
  const namen = fs.readdirSync(ziel).sort();
  assert.equal(namen.length, 3);
  assert.ok(namen.every((n) => /^(eins|zwei|drei)-[0-9a-f]{8}\.wav$/.test(n)), namen.join(','));
  const x = lesen24(path.join(ziel, namen.find((n) => n.startsWith('eins'))));
  let sp = 0;
  for (const v of x) sp = Math.max(sp, Math.abs(v));
  assert.ok(Math.abs(db(sp) + 3) < 0.05, `the normalised peak is -3 dBFS: ${db(sp).toFixed(3)}`);
  assert.equal(x[0], 0, 'fade in starts at silence');
  assert.ok(Math.abs(x[2 * 479 + 0]) > 0 && Math.abs(x[x.length - 2]) < 0.01, 'fade out ends near silence');
  const bytes1 = namen.map((n) => fs.readFileSync(path.join(ziel, n)));
  // second run: the same names, nothing rewritten
  const zeit = namen.map((n) => fs.statSync(path.join(ziel, n)).mtimeMs);
  const zwei = await e.ruf('POST', '/wave/batch', koerper);
  const fertig2 = await warteBatch(e, zwei.j.batch);
  assert.equal(fertig2.uebersprungen, 3, JSON.stringify(fertig2));
  assert.deepEqual(fs.readdirSync(ziel).sort(), namen);
  assert.deepEqual(namen.map((n) => fs.statSync(path.join(ziel, n)).mtimeMs), zeit, 'no file was touched');
  // a different folder and a fresh run give the same names and bytes: the result depends on input and chain only
  const ziel2 = path.join(e.d, 'ziel2');
  const drei = await warteBatch(e, (await e.ruf('POST', '/wave/batch', { ...koerper, ziel_ordner: ziel2 })).j.batch);
  assert.equal(drei.fehler.length, 0);
  assert.deepEqual(fs.readdirSync(ziel2).sort(), namen);
  assert.deepEqual(namen.map((n) => fs.readFileSync(path.join(ziel2, n))), bytes1, 'the same bytes in another folder');
});

test('batch route: the same source several times in one job gives no temp file race and one clean file', async (t) => {
  const e = await bereit(t);
  const { q, ziel } = quellOrdner(e);
  const eins = { pfad: path.join(q, 'eins.wav') };
  const start = await e.ruf('POST', '/wave/batch', { quellen: [eins, eins, eins, eins], ops: [{ op: 'gain', db: -6 }], ziel_ordner: ziel, format: 'wavf32' });
  assert.equal(start.code, 202, JSON.stringify(start.j));
  const fertig = await warteBatch(e, start.j.batch);
  assert.deepEqual([fertig.fertig, fertig.fehler.length], [4, 0], JSON.stringify(fertig));
  const namen = fs.readdirSync(ziel);
  assert.equal(namen.length, 1, namen.join(','));
  assert.ok(!namen.some((n) => n.endsWith('.teil')));
});

test('batch route: a list of sources (clip, file), refusals, and a failing file is listed', async (t) => {
  const e = await bereit(t);
  const { q, ziel } = quellOrdner(e);
  const kaputt = path.join(q, 'kaputt.wav');
  fs.writeFileSync(kaputt, Buffer.alloc(3));                                   // not a whole frame: the test decoder returns an odd-length buffer
  const ops = [{ op: 'gain', db: -6 }];
  const start = await e.ruf('POST', '/wave/batch', { quellen: [{ clip_id: e.clip().id }, { pfad: path.join(q, 'eins.wav') }, { pfad: kaputt }], ops, ziel_ordner: ziel, format: 'wavf32' });
  assert.equal(start.code, 202, JSON.stringify(start.j));
  const fertig = await warteBatch(e, start.j.batch);
  assert.equal(fertig.gesamt, 3);
  assert.equal(fertig.dateien.length + fertig.fehler.length, 3, JSON.stringify(fertig));
  assert.ok(fertig.dateien.length >= 2, 'the clip and the good file were written');
  const klipp = fertig.dateien.find((x) => x.quelle === e.clip().id);
  assert.ok(klipp && fs.existsSync(klipp.datei), 'the clip source is written');
  assert.equal(lieseWav(klipp.datei).length, SR * 2);
  const ruf = (k) => e.ruf('POST', '/wave/batch', { quellen: [{ pfad: path.join(q, 'eins.wav') }], ops, ziel_ordner: ziel, ...k });
  assert.deepEqual([(await ruf({ ops: [{ op: 'trim', bereich: { von: 0, bis: 100 } }] })).j.fehler], ['op_nicht_im_batch']);
  assert.deepEqual([(await ruf({ ziel_ordner: '/etc/djk-batch' })).j.fehler], ['pfad_ausserhalb']);
  assert.deepEqual([(await ruf({ ziel_ordner: `${e.d}/../x` })).j.fehler], ['argument_ungueltig']);
  assert.deepEqual([(await ruf({ ziel_ordner: path.join(e.d, '.versteckt') })).j.fehler], ['pfad_ausserhalb']);
  assert.deepEqual([(await ruf({ format: 'mp3' })).j.fehler], ['argument_ungueltig']);
  assert.deepEqual([(await ruf({ quellen: { ordner: '/etc' } })).j.fehler], ['pfad_ausserhalb']);
  assert.deepEqual([(await ruf({ quellen: [] })).j.fehler], ['keine_quellen']);
  assert.deepEqual([(await ruf({ quellen: Array.from({ length: 201 }, () => ({ sha: 'a'.repeat(64) })) })).j.fehler], ['zu_viele_quellen']);
  assert.deepEqual([(await ruf({ zusatz: 1 })).j.fehler], ['argument_unbekannt']);
  const unbekannt = await e.ruf('GET', '/wave/batch/gibt-es-nicht');
  assert.deepEqual([unbekannt.code, unbekannt.j.fehler], [404, 'batch_unbekannt']);
});

test('batch route: the whole chain with stretch measures 1.5 times the length at the same pitch', { skip: ohneRb }, async (t) => {
  const e = await bereit(t);
  const { ziel } = quellOrdner(e);
  const q = path.join(e.d, 'ton');
  fs.mkdirSync(q);
  fs.writeFileSync(path.join(q, 'a440.wav'), Buffer.from(sinus(2 * SR, 440, 0.4).buffer));
  const start = await e.ruf('POST', '/wave/batch', { quellen: { ordner: q }, ziel_ordner: ziel,
    ops: [{ op: 'normalisieren', art: 'spitze', ziel: -1 }, { op: 'fade', richtung: 'ein', kurve: 'equal_power', laenge_ms: 5 }, { op: 'dehnen', faktor: 1.5 }], format: 'wavf32' });
  const fertig = await warteBatch(e, start.j.batch);
  assert.equal(fertig.fehler.length, 0, JSON.stringify(fertig));
  const w = lieseWav(fertig.dateien[0].datei);
  assert.equal(w.length / 2, 3 * SR);
  assert.ok(Math.abs(spitzenFrequenz(w, 50000) - 440) < 1.5);
});
