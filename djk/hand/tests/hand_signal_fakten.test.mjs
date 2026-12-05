// W28 S5: `mischung` takes the pitches and the sounds of a stream from the evaluation of its pattern (the events, as the facts of the pattern check do),
// not from the pattern text, and names a kit or sample stream with a strong 2-6 kHz level as a possible masker of the melody.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { faktenVonEreignissen, maskiererVon, MASKER_DB } from '../hand_signal.ts';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const ev = (ton, s) => ({ beat: 0, laenge: 0.25, ton, werte: s !== undefined ? { s } : {} });
// one bar of the ring: six bands sub, tief, tiefmitte, mitte, praesenz (2-6 kHz), hoch
const bar = (n, praesenz, einsaetze = 16) => ({ takt: n, n: 2000, spitze_db: -6, rms_db: -20, baender_db: [-60, -50, -40, -30, praesenz, -40], einsaetze, praesenz_rel_db: -20, praesenz_rel_spitze_db: -15 });

test('faktenVonEreignissen: events, how many carry a pitch, the sounds, the pitch classes and the mean pitch', () => {
  const f = faktenVonEreignissen([ev(60), ev(64), ev(67), ev(72)]);
  assert.deepEqual(f, { ereignisse: 4, mit_ton: 4, klaenge: [], klassen: [2, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0], mittel_midi: 65.75 });
  const h = faktenVonEreignissen([ev(null, 'hh'), ev(null, 'hh'), ev(null, 'oh')]);
  assert.deepEqual(h, { ereignisse: 3, mit_ton: 0, klaenge: ['hh', 'oh'], klassen: new Array(12).fill(0), mittel_midi: null });
  assert.deepEqual(faktenVonEreignissen([]), { ereignisse: 0, mit_ton: 0, klaenge: [], klassen: new Array(12).fill(0), mittel_midi: null });
});

test('faktenVonEreignissen: events that do not say whether they have a pitch are no facts', () => {
  assert.equal(faktenVonEreignissen([{ beat: 0 }]), null);
  assert.equal(faktenVonEreignissen('x'), null);
  assert.equal(faktenVonEreignissen(undefined), null);
});

const hat = { name: 'erz/1', rolle: 'schlag', fakten: faktenVonEreignissen([ev(null, 'hh')]) };
const lead = (n = 'erz/5', midi = 72) => ({ name: n, rolle: 'ton', fakten: faktenVonEreignissen([ev(midi)]) });

test('maskiererVon: a sample stream whose 2-6 kHz level is at or above the melody\'s minus the margin is named, with both levels', () => {
  assert.equal(MASKER_DB, 3);
  const m = maskiererVon([{ ...hat, takte: [bar(1, -18), bar(2, -18)] }, { ...lead(), takte: [bar(1, -20), bar(2, -20)] }]);
  assert.equal(m.length, 1);
  assert.deepEqual({ ...m[0], urteil: undefined }, { strom: 'erz/1', klaenge: ['hh'], gegen: 'erz/5', praesenz_db: -18, melodie_praesenz_db: -20, differenz_db: 2, urteil: undefined });
  assert.equal(m[0].urteil, 'erz/1 (hh) may mask erz/5: its 2-6 kHz level is -18.0 dBFS, 2.0 dB above the melody\'s -20.0 dBFS');
});

test('maskiererVon: 2.9 dB under the melody still masks, 3.1 dB under does not; a silent or empty ring says nothing', () => {
  const mit = (d) => maskiererVon([{ ...hat, takte: [bar(1, -20 - d)] }, { ...lead(), takte: [bar(1, -20)] }]);
  assert.equal(mit(2.9).length, 1);
  assert.match(mit(2.9)[0].urteil, /2\.9 dB under the melody's/);
  assert.equal(mit(3.1).length, 0);
  const still = { takt: 1, n: 1, spitze_db: -200, rms_db: -200, baender_db: [-200, -200, -200, -200, -200, -200], einsaetze: 0, praesenz_rel_db: -200, praesenz_rel_spitze_db: -200 };
  assert.deepEqual(maskiererVon([{ ...hat, takte: [still] }, { ...lead(), takte: [bar(1, -20)] }]), []);
  assert.deepEqual(maskiererVon([{ ...hat, takte: [bar(1, -18)] }, { ...lead(), takte: [] }]), []);
});

test('maskiererVon: the melody is the tonal stream with the highest mean pitch; no tonal stream, no melody, no verdict; a stream without a sound name is no sample', () => {
  const m = maskiererVon([{ ...hat, takte: [bar(1, -18)] }, { ...lead('erz/6', 36), takte: [bar(1, -40)] }, { ...lead('erz/7', 79), takte: [bar(1, -20)] }]);
  assert.equal(m[0].gegen, 'erz/7');
  assert.deepEqual(maskiererVon([{ ...hat, takte: [bar(1, -18)] }]), []);
  const ohneKlang = { name: 'erz/1', rolle: 'schlag', fakten: faktenVonEreignissen([ev(null)]) };
  assert.deepEqual(maskiererVon([{ ...ohneKlang, takte: [bar(1, -18)] }, { ...lead(), takte: [bar(1, -20)] }]), []);
});

// ---- the tool against a fake page server ----
async function verbinde(t, { text, ereignisse, ring }) {
  const s = http.createServer((q, a) => {
    let roh = '';
    q.on('data', (b) => { roh += b; });
    q.on('end', () => {
      const ende = (code, j) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      const [pfad, abfrage] = q.url.split('?');
      const par = new URLSearchParams(abfrage ?? '');
      if (pfad === '/lage') return ende(200, { uhr: { beat: 100, bpm: 240 }, taktart: 4, regler: {} });
      if (q.method === 'GET' && pfad === '/strudel') return ende(200, { text: text[par.get('strom')] ?? '', ziel: par.get('strom') === '1' ? 'kit:battery' : null });
      if (pfad === '/strudel/ereignisse') { const e = ereignisse?.(JSON.parse(roh).text); return e === undefined ? ende(404, { fehler: 'nicht' }) : ende(200, { ok: true, ereignisse: e }); }
      if (pfad === '/ohr/takte') {
        const namen = (par.get('kanaele') ?? '').split(',');
        return ende(200, { bpm: 240, pro_takt: 4, takte_angefragt: 4, takte_geliefert: 2, kanaele: Object.fromEntries(namen.map((n) => [n, ring[n] ?? [bar(1, -30), bar(2, -30)]])) });
      }
      return ende(200, { ok: true });
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return c;
}
const rufe = async (c, args) => JSON.parse((await c.callTool({ name: 'mischung', arguments: args })).content[0].text);
// the melody is written so that the text cannot be read: note(cat(...)) holds no note("...") literal
const LEAD = 'note(cat("c4 e4", "g4 [c5,e5]")).s("sawtooth")';
const HAT = 's("hh*16").bank("RolandTR909")';
const auswertung = (code) => (code === LEAD ? [ev(60), ev(64), ev(67), ev(72), ev(76)] : code === HAT ? Array.from({ length: 16 }, () => ev(null, 'hh')) : undefined);

test('mischung: the melody the text cannot read is tonal and has its notes, the hat is named as a masker with both levels', async (t) => {
  const c = await verbinde(t, { text: { 1: HAT, 5: LEAD }, ereignisse: auswertung, ring: { 'erz/1': [bar(1, -18), bar(2, -18)], 'erz/5': [bar(1, -20), bar(2, -20)] } });
  const j = await rufe(c, { strom: ['erz/1', 'erz/5'], takte: 2 });
  assert.equal(j.tonklang.stroeme['erz/5'].noten, 5, 'five notes from the evaluation, none from the text');
  assert.match(j.stroeme['erz/5'].takte[0].urteil, /onsets/);
  assert.doesNotMatch(j.stroeme['erz/5'].urteil, /percussion/);
  assert.match(j.stroeme['erz/1'].urteil, /percussion/);
  assert.equal(j.maskierer.length, 1);
  assert.equal(j.maskierer[0].strom, 'erz/1');
  assert.deepEqual(j.maskierer[0].klaenge, ['hh']);
  assert.equal(j.maskierer[0].gegen, 'erz/5');
  assert.equal(j.maskierer[0].differenz_db, 2);
  assert.match(j.maskierer[0].urteil, /^erz\/1 \(hh\) may mask erz\/5: /);
});

test('mischung: a quiet hat leaves no maskierer, and the answer has no such field', async (t) => {
  const c = await verbinde(t, { text: { 1: HAT, 5: LEAD }, ereignisse: auswertung, ring: { 'erz/1': [bar(1, -40)], 'erz/5': [bar(1, -20)] } });
  const j = await rufe(c, { strom: ['erz/1', 'erz/5'], takte: 2 });
  assert.ok(!('maskierer' in j));
});

test('mischung: the evaluation is not available: the pattern text is read as before, and no masker is named (no sound names)', async (t) => {
  const c = await verbinde(t, { text: { 1: HAT, 5: 'note("c4 e4 g4")' }, ereignisse: () => undefined, ring: { 'erz/1': [bar(1, -18)], 'erz/5': [bar(1, -20)] } });
  const j = await rufe(c, { strom: ['erz/1', 'erz/5'], takte: 2 });
  assert.equal(j.tonklang.stroeme['erz/5'].noten, 3);
  assert.match(j.stroeme['erz/1'].urteil, /percussion/);
  assert.ok(!('maskierer' in j));
});

test('mischung: degrees without a resolved pitch stay tonal (the text says degrees), a pattern that follows the lane keeps its text reading', async (t) => {
  const grad = 'n("0 2 4").s("sawtooth")';
  const c = await verbinde(t, { text: { 5: grad }, ereignisse: () => [ev(null), ev(null), ev(null)], ring: {} });
  const j = await rufe(c, { strom: ['erz/5'], takte: 2 });
  assert.doesNotMatch(j.stroeme['erz/5'].urteil, /percussion/);
  assert.equal(j.tonklang.stroeme['erz/5'].urteil, 'scale degrees, key not checked');
});
