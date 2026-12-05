// Wave 28 S2 and S3: what the answers say about the level ring.
// S2: `klingt` behind a closed fader with a sounding generator adds the low end of that stream against the kick stream, read from the ring before the fader.
// S3: a stream without a slot in the ring (stream 10 on a kern from before wave 28 K4) gets a plain reason in `klingt`, in `mischung` and in `oszilloskop`;
//     the reason appears only while the page server answers kein_ring_kanal, so it goes away by itself when the kern writes the slot.
// Fake page server: /lage, /proj/aktuell, /graphen, GET /strudel, POST /strudel/ereignisse, POST /strudel, /pegel, /ohr/takte, /oszi.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');
const kanal = (db) => ({ n: 9, max_db: db, median_db: db });
// a bar of the ring: the six bands are sub 30-90, tief 90-250, tiefmitte, mitte, praesenz, hoch
const bar = (n, sub, tief = sub - 6) => ({ takt: n, n: 2000, spitze_db: -6, rms_db: -20, baender_db: [sub, tief, -30, -32, -45, -60], einsaetze: 4, praesenz_rel_db: -20, praesenz_rel_spitze_db: -15 });
const still = (n) => ({ takt: n, n: 2000, spitze_db: -200, rms_db: -200, baender_db: [-200, -200, -200, -200, -200, -200], einsaetze: 0, praesenz_rel_db: -200, praesenz_rel_spitze_db: -200 });
const KEIN_SLOT = { code: 409, j: { fehler: 'kein_ring_kanal', kanal: 'erz/10' } };

// bpm 240: one bar lasts 1 s; beat 100 is a bar line (bar 26), so the new pattern takes effect at once and the window is 1 s
async function verbinde(t, o = {}) {
  const z = { lesungen: [], ring: {}, strudel: {}, ...o };
  const lage = { uhr: { beat: 100, bpm: 240, naechster_takt: 26 }, regler: { 'erz/3/fader': -70, 'erz/10/fader': -70, 'erz/5/fader': -70 }, studio: { stroeme: [] }, ...(z.lage ?? {}) };
  const s = http.createServer((q, a) => {
    let roh = '';
    q.on('data', (b) => { roh += b; });
    q.on('end', () => {
      z.lesungen.push(`${q.method} ${q.url}`);
      const ende = (code, j) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      const [pfad, abfrage] = q.url.split('?');
      const par = new URLSearchParams(abfrage ?? '');
      if (pfad === '/lage') return ende(200, lage);
      if (pfad === '/proj/aktuell') return ende(200, { projekt: { spuren: z.spuren ?? [{ art: 'strom', strom: 3, nr: 12, id: 'a' }, { art: 'strom', strom: 5, nr: 15, id: 'c' }, { art: 'strom', strom: 10, nr: 16, id: 'd' }] } });
      if (pfad === '/graphen') return ende(200, { geladen: z.geladen ?? {} });
      if (pfad === '/strudel/ereignisse') return ende(200, { ok: true, ereignisse: [{ beat: 0 }] });
      if (q.method === 'GET' && pfad === '/strudel') return ende(200, z.strudel[par.get('strom')] ?? { ziel: null, text: '' });
      if (pfad === '/strudel') return ende(200, { ok: true, strom_spur: 'x', hinweise: [] });
      if (pfad === '/pegel') return ende(200, { sek: 1, kanaele: z.pegel ?? {} });
      if (pfad === '/ohr/takte') {
        const namen = (par.get('kanaele') ?? '').split(',');
        if (z.ringFehler) { const f = z.ringFehler(namen); if (f) return ende(f.code, f.j); }
        return ende(200, { bpm: 240, pro_takt: 4, takte_angefragt: 3, takte_geliefert: 3, kanaele: Object.fromEntries(namen.map((n) => [n, z.ring[n] ?? [bar(1, -20), bar(2, -20), bar(3, -20)]])) });
      }
      if (pfad === '/oszi') { if (z.ringFehler) { const f = z.ringFehler([par.get('kanal')]); if (f) return ende(f.code, f.j); } return ende(200, { kanal: par.get('kanal'), n: 1, spitze_db: -10 }); }
      return ende(200, { ok: true });
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, z };
}
const rufe = async (c, name, args) => JSON.parse((await c.callTool({ name, arguments: args })).content[0].text);
const KICK = { 1: { ziel: 'kit:techno', text: 's("bd*4")' } };
const heiss3 = { 'spur/12': kanal(-200), 'strom/3': kanal(-12) };

test('S2: closed fader, hot generator: klingt.tief compares the stream with the kick stream from the ring before the fader', async (t) => {
  const { c, z } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3,
    ring: { 'erz/3': [bar(26, -14), bar(27, -14), bar(28, -14)], 'erz/1': [bar(1, -17), bar(2, -17), bar(3, -17)] } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.equal(j.klingt.tief.gegen, 1);
  assert.match(j.klingt.tief.urteil, /^erz\/3 leads below 120 Hz by 3\.0 dB in the sub band/);
  assert.equal(j.klingt.tief.zahlen.baender_db['erz/3'].sub, -14);
  assert.equal(j.klingt.tief.zahlen.baender_db['erz/1'].sub, -17);
  assert.equal(j.klingt.tief.zahlen.differenz_db.sub, 3);
  assert.ok(z.lesungen.some((l) => /^GET \/ohr\/takte\?kanaele=erz(%2F|\/)3(%2C|,)erz(%2F|\/)1/.test(l)), z.lesungen.join(' | '));
  // both are strong below 120 Hz: one sentence, behind the line that says the stream does not sound
  assert.match(j.hinweise[0], /^this stream does not sound/);
  assert.equal(j.hinweise[1], 'stream 3 and stream 1 both carry strong low end (sub band -14 and -17 dBFS): opened together they compete below 120 Hz; give this stream the gaps of the kick (schritte shows the steps) before you open the fader');
});

test('S2: a weak low end on one side says the numbers and no sentence', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c4*4")' } }, pegel: heiss3,
    ring: { 'erz/3': [bar(26, -40), bar(27, -40), bar(28, -40)], 'erz/1': [bar(1, -17), bar(2, -17), bar(3, -17)] } });
  const j = await rufe(c, 'strudel', { code: 'note("c4*4")', strom: 3 });
  assert.match(j.klingt.tief.urteil, /^erz\/1 leads below 120 Hz by 23\.0 dB/);
  assert.equal(j.hinweise.length, 1, JSON.stringify(j.hinweise));
});

test('S2: an open fader (the stream sounds) reads no ring and adds no tief', async (t) => {
  const { c, z } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, lage: { regler: { 'erz/3/fader': -6 } }, pegel: { 'spur/12': kanal(-14), 'strom/3': kanal(-12) } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.deepEqual(j.klingt, { strom: 3, pegel_db: -14 });
  assert.ok(!z.lesungen.some((l) => l.includes('/ohr/takte')));
});

test('S2: a closed fader with nothing before it either has nothing to compare: no tief', async (t) => {
  const { c, z } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: { 'spur/12': kanal(-200), 'strom/3': kanal(-200) } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.tief, undefined);
  assert.ok(!z.lesungen.some((l) => l.includes('/ohr/takte')));
});

test('S2: without a kick stream there is nothing to compare against, no tief and no ring read', async (t) => {
  const { c, z } = await verbinde(t, { strudel: { 1: { ziel: 'kit:techno', text: 's("hh*8")' }, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3 });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.equal(j.klingt.tief, undefined);
  assert.ok(!z.lesungen.some((l) => l.includes('/ohr/takte')));
});

test('S2: the kick can also be a graph named kick on a Baukasten stream; a stream is never compared with itself', async (t) => {
  const { c, z } = await verbinde(t, { geladen: { 'erz/5': 'kick-808' }, strudel: { 5: { ziel: 'bk:kick-808', text: 'note("c1*4")' }, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3,
    ring: { 'erz/3': [bar(26, -14), bar(27, -14), bar(28, -14)], 'erz/5': [bar(1, -15), bar(2, -15), bar(3, -15)] } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.tief.gegen, 5);
  assert.ok(z.lesungen.some((l) => /ohr\/takte/.test(l)));
  const k = await verbinde(t, { geladen: { 'erz/5': 'kick-808' }, strudel: { 5: { ziel: 'bk:kick-808', text: 'note("c1*4")' } }, lage: { regler: { 'erz/5/fader': -70 } }, pegel: { 'spur/15': kanal(-200), 'strom/5': kanal(-12) } });
  const j2 = await rufe(k.c, 'strudel', { code: 'note("c1*4")', strom: 5 });
  assert.equal(j2.klingt.tief, undefined, 'the only kick is the stream itself');
});

test('S2: the new pattern has not played a whole bar yet (the bars are silent): tief says so instead of a verdict', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3,
    ring: { 'erz/3': [still(26), still(27), still(28)], 'erz/1': [bar(1, -17), bar(2, -17), bar(3, -17)] } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.tief.gegen, 1);
  assert.equal(j.klingt.tief.ungeprueft, true);
  assert.match(j.klingt.tief.grund, /erz\/3 is silent in the bars looked at/);
  assert.equal(j.hinweise.length, 1, 'no sentence about the low end without numbers');
});

test('S2: the ring holds only bars from before the write: no verdict from the old pattern is given as the new part\'s', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3,
    ring: { 'erz/3': [bar(23, -14), bar(24, -14), bar(25, -14)], 'erz/1': [bar(23, -17), bar(24, -17), bar(25, -17)] } });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.tief.ungeprueft, true);
  assert.match(j.klingt.tief.grund, /no whole bar of the new pattern of erz\/3 is in the level ring yet/);
  assert.equal(j.klingt.tief.urteil, undefined);
  assert.equal(j.hinweise.length, 1, 'no low end sentence from old material');
});

test('S2: a ring that cannot be read leaves klingt as it was', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3, ringFehler: () => ({ code: 409, j: { fehler: 'kein_ring' } }) });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.still, true);
  assert.equal(j.klingt.tief.ungeprueft, true);
  assert.match(j.klingt.tief.grund, /level ring could not be read \(kein_ring\)/);
});

test('S3: stream 10 has no ring slot: klingt says so plainly and what is read instead', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 10: { ziel: 'bk:pad', text: 'note("c3")' } }, lage: { regler: { 'erz/10/fader': -6 } },
    pegel: { 'spur/16': kanal(-14), 'strom/10': kanal(-9) }, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'strudel', { code: 'note("c3")', strom: 10 });
  assert.equal(j.klingt.pegel_db, -14);
  assert.equal(j.klingt.ring.lesbar, false);
  assert.match(j.klingt.ring.grund, /^erz\/10 has no slot in the level ring of this kern: it cannot be read before its fader there \(no grid verdict, no low end comparison\)\. What is read instead: the level after the fader \(this answer, the track\) and pegel strom\/10 before the fader\.$/);
});

test('S3: stream 10 behind a closed fader: the reason stands instead of tief', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 10: { ziel: 'bk:pad', text: 'note("c1")' } }, pegel: { 'spur/16': kanal(-200), 'strom/10': kanal(-12) }, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'strudel', { code: 'note("c1")', strom: 10 });
  assert.equal(j.klingt.still, true);
  assert.equal(j.klingt.tief, undefined);
  assert.equal(j.klingt.ring.lesbar, false);
});

test('S3: a kick on stream 10 cannot be read: tief says which side is missing', async (t) => {
  const { c } = await verbinde(t, { strudel: { 10: { ziel: 'kit:techno', text: 's("bd*4")' }, 3: { ziel: null, text: 'note("c1*4")' } }, pegel: heiss3, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'strudel', { code: 'note("c1*4")', strom: 3 });
  assert.equal(j.klingt.tief.gegen, 10);
  assert.equal(j.klingt.tief.ungeprueft, true);
  assert.match(j.klingt.tief.grund, /^erz\/10 has no slot in the level ring/);
  assert.equal(j.klingt.ring, undefined, 'stream 3 itself has its slot');
});

test('S3: once the kern writes the slot (the ring answers) no reason appears', async (t) => {
  const { c } = await verbinde(t, { strudel: { ...KICK, 10: { ziel: 'bk:pad', text: 'note("c3")' } }, lage: { regler: { 'erz/10/fader': -6 } }, pegel: { 'spur/16': kanal(-14), 'strom/10': kanal(-9) } });
  const j = await rufe(c, 'strudel', { code: 'note("c3")', strom: 10 });
  assert.deepEqual(j.klingt, { strom: 10, pegel_db: -14 });
});

test('S3: streams 1 to 3 always have their slot: klingt does not even ask the ring', async (t) => {
  const { c, z } = await verbinde(t, { strudel: { ...KICK, 3: { ziel: null, text: 'note("c3")' } }, lage: { regler: { 'erz/3/fader': -6 } }, pegel: { 'spur/12': kanal(-14), 'strom/3': kanal(-9) } });
  await rufe(c, 'strudel', { code: 'note("c3")', strom: 3 });
  assert.ok(!z.lesungen.some((l) => l.includes('/ohr/takte')));
});

test('S3: mischung with strom 10 answers the reason for that channel and still judges the others', async (t) => {
  const { c } = await verbinde(t, { strudel: { 5: { ziel: 'bk:lead', text: 'note("a4 c5")' }, 10: { ziel: 'bk:pad', text: 'note("a2")' } }, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'mischung', { strom: ['erz/5', 10], takte: 3 });
  assert.equal(j.fehler, undefined, JSON.stringify(j));
  assert.ok(j.stroeme['erz/5'].takte.length === 3, 'the stream with a slot is judged');
  assert.equal(j.stroeme['erz/10'].ungeprueft, true);
  assert.match(j.stroeme['erz/10'].grund, /^erz\/10 has no slot in the level ring of this kern/);
  assert.ok(j.tonklang.stroeme['erz/10'], 'the written notes of stream 10 are still read');
});

test('S3: mischung with only stream 10 is a plain 409 with the reason, not a bare error code', async (t) => {
  const { c } = await verbinde(t, { strudel: { 10: { ziel: 'bk:pad', text: 'note("a2")' } }, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'mischung', { strom: [10], takte: 3 });
  assert.equal(j.fehler, 'kein_ring_kanal');
  assert.match(j.text, /^erz\/10 has no slot in the level ring of this kern/, 'a tool error carries fehler and text');
});

test('S3: mischung vergleich with a channel that has no slot says why there is no comparison', async (t) => {
  const { c } = await verbinde(t, { strudel: { 1: { ziel: 'kit:techno', text: 's("bd*4")' }, 10: { ziel: 'bk:pad', text: 'note("a1")' } }, ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'mischung', { strom: ['erz/1', 10], vergleich: true, takte: 2 });
  assert.equal(j.vergleich.ungeprueft, true);
  assert.match(j.vergleich.grund, /erz\/10 has no slot in the level ring/);
});

test('S3: oszilloskop of erz/10 answers the 409 with the reason', async (t) => {
  const { c } = await verbinde(t, { ringFehler: (n) => (n.includes('erz/10') ? KEIN_SLOT : null) });
  const j = await rufe(c, 'oszilloskop', { kanal: 'erz/10', sek: 3 });
  assert.equal(j.fehler, 'kein_ring_kanal');
  assert.match(j.text, /^erz\/10 has no slot in the level ring of this kern/);
});

test('S3: another stream channel the kern does not write (an old kern, erz/5) gets the restart reason, not the stream 10 text', async (t) => {
  const { c } = await verbinde(t, { ringFehler: (n) => (n.includes('erz/5') ? { code: 409, j: { fehler: 'kein_ring_kanal', kanal: 'erz/5' } } : null) });
  const j = await rufe(c, 'oszilloskop', { kanal: 'erz/5', sek: 3 });
  assert.equal(j.fehler, 'kein_ring_kanal');
  assert.match(j.text, /^erz\/5 is not written by this running kern \(a kern from before that channel was added\): restart the studio to get it/);
});

test('S3: a working ring answer passes through untouched', async (t) => {
  const { c } = await verbinde(t, {});
  const r = await c.callTool({ name: 'oszilloskop', arguments: { kanal: 'erz/5', sek: 3 } });
  assert.notEqual(r.isError, true);
  assert.doesNotMatch(r.content[0].text, /no slot|restart the studio/);
});
