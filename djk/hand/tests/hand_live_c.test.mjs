// Wave 22 lane C: the live hand (regler with several moves, stille alles, warte bis_takt, ...), against a stub page server over stdio.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { voll } from './support/proj_change_full.mjs';

const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

async function aufbau(t, antworten) {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => {
      const koerper = b ? JSON.parse(b) : null;
      gesehen.push({ methode: q.method, pfad: q.url, koerper, aufruf: q.headers['x-djk-aufruf'] });
      const [code, j] = antworten(q.method, q.url, koerper) ?? [404, { fehler: 'unbekannt' }];
      a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  return { c, gesehen };
}
const rufe = async (c, name, args) => { const r = await c.callTool({ name, arguments: args ?? {} }); return { fehler: r.isError === true, j: JSON.parse(r.content[0].text) }; };

test('C1 regler: griffe carries several moves, one entry per move, all on one bar', async (t) => {
  const { c, gesehen } = await aufbau(t, (m, u, k) => (u === '/regler'
    ? [200, { ok: true, felder: { id: 7, ab_beat: 16 }, quittung: { status: 2 }, pfad: k.pfad }] : null));
  const r = await rufe(c, 'regler', { griffe: [{ pfad: 'master/pegel', nach: -3, takte: 2 }, { pfad: 'pad/1/trim', nach: 4 }, { pfad: 'erz/1/filter', nach: 0.5, ab: 'phrase' }] });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.griffe.length, 3);
  assert.deepEqual(r.j.griffe.map((g) => g.pfad), ['master/pegel', 'pad/1/trim', 'erz/1/filter']);
  assert.equal(r.j.griffe.every((g) => g.code === 200 && g.ok === true), true);
  assert.equal(r.j.gleicher_takt, true);
  const posts = gesehen.filter((g) => g.pfad === '/regler');
  assert.equal(posts.length, 3);
  assert.deepEqual(posts[0].koerper, { pfad: 'master/pegel', nach: -3, takte: 2 }, 'a move goes to the page as a single call would');
});

test('C1 regler: one refused move is named, the others stay; the call is a tool error with the reason per move', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => (u === '/regler'
    ? (k.pfad === 'cue/pegel' ? [409, { fehler: 'nur_hand', text: 'nur hand' }] : [200, { ok: true, felder: { id: 1, ab_beat: 8 }, quittung: { status: 2 } }]) : null));
  const r = await rufe(c, 'regler', { griffe: [{ pfad: 'pad/1/trim', nach: 1 }, { pfad: 'cue/pegel', nach: -10 }] });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'teilweise');
  assert.match(r.j.text, /cue\/pegel: nur_hand/);
  assert.equal(r.j.detail.griffe[0].code, 200);
  assert.equal(r.j.detail.griffe[1].fehler, 'nur_hand');
});

test('C1 regler: griffe is refused with argument_ungueltig when empty, over 8, mixed with pfad, or an entry has no pfad/nach', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true }]);
  const neun = Array.from({ length: 9 }, () => ({ pfad: 'pad/1/trim', nach: 0 }));
  for (const args of [{ griffe: [] }, { griffe: neun }, { griffe: [{ pfad: 'pad/1/trim', nach: 0 }], pfad: 'pad/1/trim', nach: 0 }, { griffe: [{ pfad: 'pad/1/trim' }] }, { griffe: 'x' },
    { griffe: [{ pfad: 'deck/1/bk/14', nach: 1 }], hold_beats: 2 }]) {
    const r = await rufe(c, 'regler', args);
    assert.equal(r.fehler, true, JSON.stringify(args));
    assert.equal(r.j.fehler, 'argument_ungueltig');
  }
  assert.equal(gesehen.length, 0, 'nothing reached the page');
});

test('C1 regler: a single move is exactly as before', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, felder: { id: 1 }, quittung: { status: 2 } }]);
  const r = await rufe(c, 'regler', { pfad: 'pad/1/trim', nach: 2, takte: 0 });
  assert.equal(r.fehler, false);
  assert.equal(r.j.griffe, undefined);
  assert.deepEqual(gesehen[0].koerper, { pfad: 'pad/1/trim', nach: 2, takte: 0 });
});

// C3: stille with alles also stops what the hand may stop and names it, with the master level after it
const STAND = {
  '/lage': [200, { decks: [{ deck: 1, status: 2 }, { deck: 2, status: 0 }, { deck: 3, status: 3 }, { deck: 4, status: 1 }], regler: { 'master/pegel': -6 } }],
  '/maschine/stand': [200, { 1: null, 2: { spuren: [{ lauf: { muster: 3 } }, { lauf: { muster: null } }], lauf: { muster: 3 } }, 3: { spuren: [{ lauf: { muster: null } }], lauf: { muster: null } }, 4: null }],
  '/loopdeck/stand': [200, { player: { tracks: [{ lauf: { zelle: null } }, { lauf: { zelle: 2 } }] } }],
};
const stilleStub = (extra = {}) => (m, u, k) => {
  if (extra[u]) return extra[u];
  if (m === 'GET' && STAND[u]) return STAND[u];
  if (u === '/strudel') return [200, { ok: true }];
  if (u === '/szene') return [200, { ok: true }];
  return [200, { ok: true }];
};

test('C3 stille alles: stops running decks, machines, loop decks and the transport, names them, reports the master level', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub());
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.ok(r.j.stroeme.length >= 3, 'the strudel silence stays');
  const stopps = gesehen.filter((g) => g.methode === 'POST' && /stopp|transport/.test(g.pfad)).map((g) => `${g.pfad} ${JSON.stringify(g.koerper)}`).sort();
  assert.deepEqual(stopps, ['/deck/stopp {"deck":1}', '/deck/stopp {"deck":3}', '/loopdeck/stopp {}', '/maschine/stopp {"platz":2}', '/proj/transport {"aktion":"stopp"}'].sort());
  assert.deepEqual(r.j.gestoppt.map((x) => x.art + (x.nr ?? '')).sort(), ['deck1', 'deck3', 'loopdeck', 'maschine2', 'transport']);
  assert.equal(r.j.master_pegel, -6);
});

test('C3 stille alles: a transport the person started is refused and said so; nothing else breaks', async (t) => {
  const { c } = await aufbau(t, stilleStub({ '/proj/transport': [409, { fehler: 'transport_laeuft', text: 'person runs it' }] }));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.nicht_gestoppt.length, 1);
  assert.deepEqual([r.j.nicht_gestoppt[0].art, r.j.nicht_gestoppt[0].grund], ['transport', 'transport_laeuft']);
  assert.equal(r.j.gestoppt.some((x) => x.art === 'transport'), false);
});

test('C3 stille without alles stays as before: only the strudel streams, no other stop', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub());
  const r = await rufe(c, 'stille', {});
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.gestoppt, undefined);
  assert.equal(gesehen.some((g) => /\/(deck|loopdeck|maschine)\/stopp|\/proj\/transport|\/abbruch/.test(g.pfad)), false);
});

test('C3 stille alles ends my automation tracks before anything is silenced, so none starts a machine again', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub({ '/spur': [200, [{ name: 'drop', quelle: 'cypher' }, { name: 'his', quelle: 'andreas' }]] }));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  const posts = gesehen.filter((g) => g.methode === 'POST').map((g) => g.pfad);
  assert.ok(posts.includes('/abbruch'), posts.join(' '));
  assert.ok(posts.indexOf('/szene') < posts.indexOf('/abbruch'), 'the snapshot first');
  assert.ok(posts.indexOf('/abbruch') < posts.indexOf('/strudel'), 'no pattern of a track writes over the silence');
  assert.ok(posts.indexOf('/abbruch') < posts.indexOf('/maschine/stopp'));
  assert.deepEqual(r.j.gestoppt.filter((x) => x.art === 'spur'), [{ art: 'spur', name: 'drop' }], 'the track of the human stays and is not claimed');
});

test('C3 stille alles also stops a machine that only waits for its start', async (t) => {
  const wartet = { muster: null, ab_beat: 0, wartend: { muster: 1, ab_beat: 32 } };
  const steht = { muster: null, ab_beat: 0, wartend: null };
  const { c, gesehen } = await aufbau(t, stilleStub({ '/maschine/stand': [200, { 1: { spuren: [{ lauf: wartet }, { lauf: steht }] }, 2: { spuren: [{ lauf: steht }] } }] }));
  const r = await rufe(c, 'stille', { alles: true });
  assert.deepEqual(gesehen.filter((g) => g.pfad === '/maschine/stopp').map((g) => g.koerper)[0], { platz: 1 });
  assert.ok(r.j.gestoppt.some((x) => x.art === 'maschine' && x.nr === 1), JSON.stringify(r.j.gestoppt));
  const posts = gesehen.filter((g) => g.methode === 'POST').map((g) => g.pfad);
  assert.ok(posts.indexOf('/maschine/stopp') < posts.indexOf('/strudel'), `the waiting start goes before the slow part: ${posts.join(' ')}`);
});

test('C3 stille alles also stops a loop player start that is still waiting', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub({ '/loopdeck/stand': [200, { player: { tracks: [{ lauf: { zelle: null, wartend: { zelle: 1, ab_beat: 32 } } }] } }] }));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(gesehen.filter((g) => g.pfad === '/loopdeck/stopp').length, 1);
  assert.ok(r.j.gestoppt.some((x) => x.art === 'loopdeck'), JSON.stringify(r.j.gestoppt));
});

test('C3 stille alles leaves a running track of the human alone and names it under nicht_gestoppt', async (t) => {
  const { c, gesehen } = await aufbau(t, stilleStub({ '/spur': [200, [{ name: 'drop', quelle: 'cypher' }, { name: 'his', quelle: 'andreas' }]] }));
  const r = await rufe(c, 'stille', { alles: true });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(r.j.nicht_gestoppt.filter((x) => x.art === 'spur'), [{ art: 'spur', name: 'his', grund: 'nur_andreas' }]);
  assert.equal(gesehen.some((g) => g.pfad === '/spur/stopp'), false);
});

// stille over a stream with AUTO off: the answer names the stream, says that it plays on and which strip can be closed
const sperrStub = (studio, plaetze) => (m, u, k) => {
  if (m === 'GET' && u === '/lage') return [200, { decks: [], regler: {}, plaetze, studio: { stroeme: studio } }];
  if (u === '/strudel' && studio.find((s) => s.strom === k.strom)?.autonom === false) return [409, { fehler: 'auto_aus', text: 'AUTO is off' }];
  return [200, { ok: true }];
};

test('stille with AUTO off on a stream that plays: gesperrt names it, the text names the strip to close', async (t) => {
  const studio = [{ strom: 1, autonom: false, text_kurz: 's("bd*4").gain(0.85)' }, { strom: 2, autonom: true, text_kurz: 'silence' }, { strom: 3, autonom: true, text_kurz: 'silence' }];
  const { c } = await aufbau(t, sperrStub(studio, [{ typ: 'maschine' }, null, { typ: 'strudel' }, { typ: 'loops' }]));
  const r = await rufe(c, 'stille', {});
  assert.equal(r.fehler, true);
  assert.deepEqual(r.j.detail.gesperrt, [{ strom: 1, muster: 's("bd*4").gain(0.85)', spielt: true, streifen: ['pad/1'] }]);
  assert.match(r.j.text, /AUTO is off on stream 1: .*plays on/);
  assert.match(r.j.text, /regler pad\/1\/fader to -200/);
  assert.match(r.j.text, /tell the human/);
  assert.match(r.j.fehler, /strom 1: auto_aus/);
});

test('stille with AUTO off on a stream that is silent already says that nothing of it sounds; without a lock the answer has no gesperrt', async (t) => {
  const studio = [{ strom: 1, autonom: false, text_kurz: 'silence' }, { strom: 2, autonom: true, text_kurz: 'silence' }, { strom: 3, autonom: true, text_kurz: 'silence' }];
  const a = await aufbau(t, sperrStub(studio, [null, null, { typ: 'strudel' }, null]));
  const r = await rufe(a.c, 'stille', {});
  assert.equal(r.j.detail.gesperrt[0].spielt, false);
  assert.match(r.j.text, /silence already/);
  const b = await aufbau(t, sperrStub(studio.map((s) => ({ ...s, autonom: true })), []));
  const frei = await rufe(b.c, 'stille', {});
  assert.equal(frei.fehler, false);
  assert.equal(frei.j.detail, undefined);
  assert.equal(frei.j.text, undefined);
});

// C6: warte bis_takt (an absolute bar) and takte up to 64
const uhrStub = (schritt, anfang = 0, extra = {}) => { let beat = anfang - schritt; return (m, u) => { if (u === '/lage') { beat += schritt; return [200, { uhr: { beat, bpm: 120 }, ...extra }]; } return null; }; };

test('C6 warte bis_takt: returns when the clock reaches the start of that bar, bars counted from 1', async (t) => {
  const { c, gesehen } = await aufbau(t, uhrStub(2));
  const r = await rufe(c, 'warte', { bis_takt: 3 });   // bar 3 starts at beat 8
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'takt');
  assert.equal(r.j.takt_ziel, 3);
  assert.ok(r.j.uhr.beat >= 8 && r.j.uhr.beat < 10, `beat ${r.j.uhr.beat}`);
  assert.ok(gesehen.length >= 3);
});

test('C6 warte bis_takt: a bar that has begun already answers at once, with the meter of lage', async (t) => {
  const { c, gesehen } = await aufbau(t, uhrStub(1, 30, { taktart: [3, 4] }));
  const r = await rufe(c, 'warte', { bis_takt: 5 });   // at 3 beats a bar bar 5 starts at beat 12, the clock is at 30
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'schon_da');
  // one look at the clock, no polling (the one read of the far overdue line, wave 31 G2, is not a look at the clock)
  assert.equal(gesehen.filter((g) => g.pfad === '/lage').length, 1);
  const r2 = await rufe(c, 'warte', { bis_takt: 12 });   // bar 12 starts at beat 33
  assert.equal(r2.j.grund, 'takt');
});

test('C6 warte: bis_takt and takte exclude each other, bis_takt is an integer from 1, at most 128 bars ahead; takte goes to 64', async (t) => {
  const { c } = await aufbau(t, uhrStub(500));
  for (const args of [{ bis_takt: 0 }, { bis_takt: 2.5 }, { bis_takt: 3, takte: 2 }, { bis_takt: 9999 }, { takte: 65 }, { takte: 0 }]) {
    const r = await rufe(c, 'warte', args);
    assert.equal(r.fehler, true, JSON.stringify(args));
    assert.match(r.j.fehler, /^(takte|bis_takt)$/);
  }
  const ok = await rufe(c, 'warte', { takte: 64 });
  assert.equal(ok.fehler, false, JSON.stringify(ok.j));
});

test('C6 warte: the tool says how to land a write on bar N', async (t) => {
  const { c } = await aufbau(t, () => null);
  const w = (await c.listTools()).tools.find((x) => x.name === 'warte');
  assert.match(voll(w), /bis_takt/);
  assert.match(voll(w), /bar N-1/);
  assert.equal(w.inputSchema.properties.takte.maximum, 64);
  assert.ok(w.inputSchema.properties.bis_takt);
});

test('C1 regler: a core-refused move (HTTP 200, receipt 6) is a refused move, not a success', async (t) => {
  const { c } = await aufbau(t, (m, u, k) => (u === '/regler'
    ? [200, { ok: true, felder: { id: 1, ab_beat: 8 }, quittung: { status: k.pfad === 'pad/1/trim' ? 6 : 2, grund: 'abgelehnt' } }] : null));
  const r = await rufe(c, 'regler', { griffe: [{ pfad: 'pad/1/trim', nach: 1 }, { pfad: 'master/pegel', nach: -3 }] });
  assert.equal(r.fehler, true);
  assert.equal(r.j.fehler, 'teilweise');
  assert.equal(r.j.detail.griffe[0].ok, false);
  assert.equal(r.j.detail.griffe[1].ok, true);
  assert.match(r.j.text, /1 of 2 moves refused: pad\/1\/trim/);
});

test('C1 regler: fader and trim of one container strip go out together in one call', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, felder: { id: 1, ab_beat: 8 }, quittung: { status: 2 } }]);
  const r = await rufe(c, 'regler', { griffe: [{ pfad: 'deck/1/fader', nach: 0 }, { pfad: 'deck/1/trim', nach: -4 }] });
  assert.equal(r.fehler, false, JSON.stringify(r.j));
  assert.deepEqual(gesehen.filter((g) => g.pfad === '/regler').map((g) => g.koerper.pfad).sort(), ['deck/1/fader', 'deck/1/trim']);
});

test('C1 regler: every move of griffe carries its own call id (one rate-limit token each)', async (t) => {
  const { c, gesehen } = await aufbau(t, () => [200, { ok: true, felder: { id: 1, ab_beat: 8 }, quittung: { status: 2 } }]);
  await rufe(c, 'regler', { griffe: [{ pfad: 'pad/1/trim', nach: 1 }, { pfad: 'pad/2/trim', nach: 1 }, { pfad: 'master/pegel', nach: -3 }] });
  const ids = gesehen.filter((g) => g.pfad === '/regler').map((g) => g.aufruf);
  assert.equal(ids.length, 3);
  assert.equal(new Set(ids).size, 3);
});
