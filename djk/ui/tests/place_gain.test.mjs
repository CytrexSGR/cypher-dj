// Owner, 2026-12-20: a new content on a place A to H starts with its GAIN at 0 dB. One place in the page server does it (the project session calls it
// after every forward change that puts a new content on a place), so every way is tested through the routes here. Undo and redo leave the GAIN alone,
// a GAIN set by hand stays as long as the content lies there, and the hint claims 0 dB only when the core took the value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';

belegeTestInstanz();
const T = { timeout: 90000 };
const HAND = { 'x-djk-quelle': 'andreas' };
const WRITE_CLOSED = -200;

// A page server with its live container and a core double that answers every command at once: `trimStatus` is the answer to a write of a trim row
async function setup(t, offset) {
  const s = await echterServer(t, 'pg', offset);
  await s.o.proj.sitzung.liveOeffnen('andreas');
  s.writes = [];        // every /k/teil on a trim row, as the page sent it
  s.trimStatus = 3;
  const send = s.o.kern.sende.bind(s.o.kern);
  s.o.kern.sende = (address, f) => {
    const r = send(address, f);
    const trim = address === '/k/teil' && /\/trim$/.test(f.pfad);
    if (trim) s.writes.push([f.pfad, f.nach]);
    if (f && f.id !== undefined) {
      setImmediate(() => s.o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: trim ? s.trimStatus : 3, ist_sample: 0, ist_beat: 0,
        grund: trim && s.trimStatus === 6 ? 'nur_hand' : '' } }));
    }
    return r;
  };
  s.row = (path, value) => s.o.vomKern({ adresse: '/e/regler', felder: { pfad: path, wert: value } });
  s.change = async (commands) => {
    const r = await s.post('/proj/aendern', { rev: s.projekt().rev, label: 'Test', befehle: commands }, HAND);
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return r.j;
  };
  s.ok = async (route, body) => {
    const r = await s.post(route, body, HAND);
    assert.equal(r.code, 200, `${route}: ${JSON.stringify(r.j)}`);
    return r.j;
  };
  return s;
}
const gainHints = (j) => (j.hinweise ?? []).filter((h) => h.hinweis === 'gain').map((h) => [h.platz, h.text]);

test('PLACES field (POST /plaetze): the new content of a place sets its GAIN to 0 dB and the answer says so', T, async (t) => {
  const s = await setup(t, 200);
  s.row('deck/1/trim', 12.09);
  const j = await s.ok('/plaetze', { platz: 1, typ: 'seq' });
  assert.deepEqual(s.writes, [['deck/1/trim', 0]]);
  assert.equal(j.hinweise.length, 1);
  assert.match(j.hinweise[0], /^the trim of place A was 12\.1 dB: it is at 0 dB for the new SEQ deck/);
});

test('proj_befehl platz_setzen (POST /proj/aendern): the same, on a strip of a module place too', T, async (t) => {
  const s = await setup(t, 201);
  s.row('pad/2/trim', -6);
  s.row('place/5/trim', 9);
  const j = await s.change([{ befehl: 'platz_setzen', platz: 4, typ: 'leer' }, { befehl: 'platz_setzen', platz: 4, typ: 'seq' },
    { befehl: 'platz_setzen', platz: 5, typ: 'seq' }]);
  assert.deepEqual(s.writes, [['pad/2/trim', 0], ['place/5/trim', 0]]);
  const hints = gainHints(j);
  assert.deepEqual(hints.map(([n]) => n), [4, 5]);
  assert.match(hints[1][1], /^the trim of place E was 9 dB: it is at 0 dB for the new SEQ deck/);
});

test('a drum machine by command and by POST /maschine/neu sets the GAIN of its place to 0 dB', T, async (t) => {
  const s = await setup(t, 202);
  s.row('place/6/trim', 8);
  s.row('deck/2/trim', 4);
  const a = await s.change([{ befehl: 'maschine_neu', platz: 6, typ: 'rb338' }]);
  assert.match(gainHints(a)[0][1], /^the trim of place F was 8 dB: it is at 0 dB for the new drum machine/);
  const b = await s.ok('/maschine/neu', { platz: 2, typ: 'rb338' });
  assert.deepEqual(s.writes, [['place/6/trim', 0], ['deck/2/trim', 0]]);
  assert.match(gainHints(b)[0][1], /^the trim of place B was 4 dB/);
});

test('POST /maschine/modul: a workbench machine loaded on a place sets its GAIN to 0 dB', T, async (t) => {
  const s = await setup(t, 203);
  const made = await s.ok('/proj/neu', { name: 'gain-box', werkbank: true, bestaetigt: true });
  await s.change([{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }]);
  assert.deepEqual(s.writes, [], 'a workbench module has no strips');
  await s.o.proj.sitzung.liveOeffnen('andreas', true);
  assert.deepEqual(s.writes, [], 'opening the live container again is no new content');
  s.row('pad/2/trim', 11);
  const j = await s.ok('/maschine/modul', { slug: made.slug, platz: 4 });
  assert.deepEqual(s.writes, [['pad/2/trim', 0]]);
  assert.match(gainHints(j)[0][1], /^the trim of place D was 11 dB: it is at 0 dB for the new drum machine/);
});

test('undo and redo leave the GAIN alone, and a GAIN set by hand stays while the content lies there', T, async (t) => {
  const s = await setup(t, 204);
  await s.change([{ befehl: 'platz_setzen', platz: 5, typ: 'seq' }]);
  s.row('place/5/trim', 5);                                   // the hand turns the knob after the content arrived
  await s.change([{ befehl: 'spur_neu', art: 'audio' }]);                                   // a change that moves nothing on a place
  await s.change([{ befehl: 'platz_setzen', platz: 5, typ: 'seq' }]).catch(() => {});   // the same kind again changes nothing
  await s.ok('/plaetze', { platz: 5, typ: 'seq' });
  assert.deepEqual(s.writes, []);
  await s.change([{ befehl: 'platz_setzen', platz: 5, typ: 'leer' }]);                     // the content goes: nothing arrives
  await s.ok('/proj/undo', { rev: s.projekt().rev });                                    // and comes back by undo
  await s.ok('/proj/redo', { rev: s.projekt().rev });
  await s.ok('/proj/undo', { rev: s.projekt().rev });
  assert.deepEqual(s.writes, []);
});

test('a refused machine or box: the page brings the old content back with `restore`, which is no new content', T, async (t) => {
  const s = await setup(t, 207);
  const held = () => s.projekt().plaetze.find((p) => p.typ === 'seq')?.gruppe;   // the only SEQ deck of this set
  await s.ok('/plaetze', { platz: 4, typ: 'seq' });
  const gruppe = held();
  s.row('pad/2/trim', 5);                                                                // set by hand for this SEQ deck
  await s.ok('/plaetze', { platz: 4, typ: 'leer' });                                     // the page frees the place for the machine
  const j = await s.ok('/plaetze', { platz: 4, typ: 'seq', gruppe_id: gruppe, restore: true });   // refused: it puts the deck back
  assert.equal(held(), gruppe);
  assert.deepEqual([s.writes, j.hinweise], [[], undefined]);
  await s.ok('/plaetze', { platz: 4, typ: 'leer' });                                     // control: the same way without the mark is a new content
  await s.ok('/plaetze', { platz: 4, typ: 'seq', gruppe_id: gruppe });
  assert.deepEqual(s.writes, [['pad/2/trim', 0]]);
});

test('a low GAIN on a strip that is open already goes to 0 too, and no hint claims that 0 dB would open it', T, async (t) => {
  const s = await setup(t, 208);
  await s.ok('/plaetze', { platz: 4, typ: 'seq' });
  s.row('pad/2/fader', 0);
  s.row('pad/2/trim', -6);
  const j = await s.ok('/plaetze', { platz: 4, typ: 'track' });
  assert.deepEqual(s.writes, [['pad/2/trim', 0]]);
  assert.match(j.hinweise[0], /^the trim of place D was -6 dB: it is at 0 dB for the new track player/);
});

test('the page is told every GAIN hint, whichever way the content came', T, async (t) => {
  const s = await setup(t, 209);
  const told = [], send = s.o.verteile.bind(s.o);
  s.o.verteile = (e) => { if (e.a === 'notice') told.push(e.f.text); return send(e); };
  s.row('place/5/trim', 9);
  s.row('place/6/trim', 8);
  await s.change([{ befehl: 'platz_setzen', platz: 5, typ: 'seq' }, { befehl: 'maschine_neu', platz: 6, typ: 'rb338' }]);
  assert.equal(told.length, 1, JSON.stringify(told));
  assert.match(told[0], /place E was 9 dB.*place F was 8 dB/);
  await s.change([{ befehl: 'spur_neu', art: 'audio' }]);
  assert.equal(told.length, 1, 'nothing to say, nothing sent');
});

test('the hint claims 0 dB only when the core took the value', T, async (t) => {
  const s = await setup(t, 205);
  s.row('deck/1/trim', 7);
  s.trimStatus = 6;
  const j = await s.ok('/plaetze', { platz: 1, typ: 'seq' });
  assert.equal(j.hinweise.length, 1);
  assert.doesNotMatch(j.hinweise[0], /at 0 dB for/);
  assert.match(j.hinweise[0], /^the trim of place A is 7 dB: the core did not take 0 dB \(nur_hand\)/);
});

test('a low GAIN that alone keeps the strip closed is left; a high GAIN goes to 0 even with the fader up', T, async (t) => {
  const s = await setup(t, 206);
  s.row('deck/2/trim', 0);
  const none = await s.ok('/plaetze', { platz: 2, typ: 'seq' });                          // already at 0: nothing to write, nothing to say
  assert.deepEqual([s.writes, none.hinweise], [[], undefined]);
  s.row('place/5/trim', -20);
  s.row('place/5/fader', -10);
  s.row('place/6/trim', 6);
  s.row('place/6/fader', 0);
  const held = await s.o.gainForNewContent({ live: true, plaetze: Array(9).fill({ typ: 'leer' }) },
    { live: true, plaetze: Array.from({ length: 9 }, (_, i) => (i === 4 || i === 5 ? { typ: 'seq', gruppe: `g${i}` } : { typ: 'leer' })) }, 'andreas');
  assert.deepEqual(s.writes, [['place/6/trim', 0]]);
  assert.match(held[0].text, /^the trim of place E stays at -20 dB: at 0 dB its fader would open the channel/);
  s.row('place/5/fader', WRITE_CLOSED);
});
