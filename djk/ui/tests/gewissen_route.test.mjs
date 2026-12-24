// Wave 26 lane GEWISSEN W1 to W3a: GET and POST /gewissen on the real page server (the clock is set by hand, 4 beats per bar), the material age fed by
// the stream writes (real check child: the same music in other words does not reset), the graph events of the book and the hint in the stream write.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';
import { schreibeLebt } from '../../generator/src/pattern_state.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s limit of the pattern check child is a load limit, not what these tests examine
const T = { timeout: 300_000 };
const EFF = { format: 'baukasten/2', name: 'eff', stimmen: 1, knoten: [{ id: 'e', art: 'eingang' }, { id: 'o', art: 'ausgang' }], kanten: [] };
const live = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  fs.writeFileSync(path.join(process.env.CYPHERDJ_BK_ORDNER, 'eff.json'), JSON.stringify(EFF));
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.bar = (n) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (n - 1) * 4, bpm: 128, bpm_pro_s: 0 }; };
  // the heartbeat of the Baukasten generators (a stream 5..10 counts only while its generator lives; it is written once per bar, so write it before each look)
  s.lebt = () => { for (const n of [5, 6, 7, 9, 10]) { fs.mkdirSync(`${s.muster}${n}`, { recursive: true }); schreibeLebt(`${s.muster}${n}`, { strom: n, ziel: 'x' }); } };
  s.gewissen = async () => { s.lebt(); return (await hol(`${s.url}/gewissen`)).json(); };
  s.zeile = async (n) => (await s.gewissen()).stand.find((z) => z.strom === n);
  s.schreib = async (strom, text) => { const r = await s.post('/strudel', { strom, text }); assert.equal(r.code, 200, JSON.stringify(r)); return r.j; };
  return s;
};

test('a write starts the age; the identical rewrite and the same music in other words do not reset it; other music does', T, async (t) => {
  const s = await live(t, 'gw1', 31);
  s.bar(11);
  await s.schreib(1, 's("bd*4")');
  s.bar(41);
  let z = await s.zeile(1);
  assert.deepEqual([z.material_seit_takt, z.takte_alt, z.quelle, z.rolle], [11, 30, 'muster', 'geruest']);
  await s.schreib(1, 's("bd*4")');
  assert.equal((await s.zeile(1)).material_seit_takt, 11, 'the identical text');
  await s.schreib(1, 's("bd bd bd bd")');
  assert.equal((await s.zeile(1)).material_seit_takt, 11, 'other words, the same events');
  await s.schreib(1, 's("bd*8")');
  z = await s.zeile(1);
  assert.deepEqual([z.material_seit_takt, z.takte_alt, z.gewissen], [41, 0, 0]);
});

test('GET /gewissen: the fields of the answer, sorted downwards, with the line and the limits', T, async (t) => {
  const s = await live(t, 'gw2', 32);
  s.bar(1);
  await s.schreib(1, 's("bd*4")');
  s.bar(20);
  await s.schreib(2, 'note("c2 c2")');
  s.bar(60);
  const g = await s.gewissen();
  assert.deepEqual([g.takt, g.quelle, g.faktor, g.schwellen], [60, 'seit_start', 1, { faellig: 24, ruhen: 48, ueberfaellig: 72 }]);
  assert.deepEqual(g.stand.map((z) => z.strom), [2, 1], 'stream 2 joined 19 bars into the piece: 40 x 1.0 = 40 before 59 x 0.4 x 1.5 = 35 (stream 1 was never out)');
  assert.deepEqual(Object.keys(g.stand[0]).sort(), ['gewicht', 'gewissen', 'material_seit_takt', 'nie_aus', 'quelle', 'rolle', 'rolle_quelle', 'strom', 'takte_alt', 'urteil']);
  assert.match(g.zeile, /^Stream 2 \(bass\) is next: 40 bars on the same material, counter 40 \(due\)/);
  assert.match(g.grenzen, /fader ride/);
});

test('a stream 5..10 counts only while its generator lives; another graph on a playing stream resets it (the events of the book)', T, async (t) => {
  const s = await live(t, 'gw3', 33);
  s.bar(5);
  await s.schreib(5, 'note("c3*4")');
  s.bar(50);
  assert.equal((await s.zeile(5)).takte_alt, 45);
  s.o.bewegung.vermerke('erz/5', 'graph');   // what the book gets from the core's /e/graph event
  const z = await s.zeile(5);
  assert.deepEqual([z.material_seit_takt, z.quelle, z.takte_alt], [50, 'graph', 0]);
  for (const n of [5, 6, 7, 9, 10]) fs.rmSync(`${s.muster}${n}/lebt.json`, { force: true });
  assert.deepEqual((await hol(`${s.url}/gewissen`).then((r) => r.json())).stand.map((x) => x.strom), [], 'no generator, nothing to count');
});

// The live session: a channel pulled to -45 dB is closed, and the groove machines carried the set while the counter did not see them.
test('a fader at -45 dB counts as closed; a running machine is a voice of its own, reset by another pattern and by a knob move', T, async (t) => {
  const s = await live(t, 'gw9', 39);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  s.bar(1);
  s.o.maschine.ereignis('/uhr', { beat: 0, bpm: 128 });
  await s.schreib(1, 's("bd*4")');
  s.o.stand.regler['erz/1/fader'] = -45;
  assert.equal((await s.zeile(1)).unhoerbar, true);
  assert.equal((await s.post('/maschine/neu', { platz: 1, typ: 'rb338' })).code, 200);
  s.o.stand.regler['deck/1/fader'] = 0;
  const spur = s.projekt().spuren.find((x) => x.mzellen).id;
  const spielt = (zelle) => s.o.maschine.ereignis('/zustand/zelle', { spur, zelle, ab_beat: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  spielt(1);
  s.bar(41);
  assert.deepEqual((await s.gewissen()).machines, [{ place: 1, patterns: [1], bars: 40, counter: 40, verdict: 'due', changed_by: 'start' }]);
  assert.equal((await s.post('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.7 })).code, 200);
  assert.deepEqual([(await s.gewissen()).machines[0].bars, (await s.gewissen()).machines[0].changed_by], [0, 'knob']);
  s.bar(60);
  spielt(2);
  assert.deepEqual([(await s.gewissen()).machines[0].patterns, (await s.gewissen()).machines[0].changed_by], [[2], 'pattern']);
  s.o.stand.regler['deck/1/fader'] = -45;
  assert.equal((await s.gewissen()).machines[0].closed, true);
});

test('POST /gewissen: rolle, gelobt, zu_viel and faktor move the counter; every refusal names its field', T, async (t) => {
  const s = await live(t, 'gw4', 34);
  s.bar(1);
  await s.schreib(2, 'note("c2 c2")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(41);
  let r = await s.post('/gewissen', { aktion: 'rolle', strom: 3, rolle: 'lead' });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.deepEqual(r.j.stand.find((z) => z.strom === 3).rolle_quelle, 'gesetzt');
  assert.equal(r.j.stand.find((z) => z.strom === 3).gewissen, 180, '40 x 3.0 x 1.5');
  r = await s.post('/gewissen', { aktion: 'faktor', wert: 0.5 });
  assert.deepEqual([r.code, r.j.faktor, r.j.stand.find((z) => z.strom === 3).gewissen], [200, 0.5, 90]);
  await s.post('/gewissen', { aktion: 'faktor', wert: 1 });
  r = await s.post('/gewissen', { aktion: 'gelobt' });
  assert.deepEqual([r.code, r.j.stand.map((z) => z.gewissen)], [200, [0, 0]]);
  s.bar(43);
  r = await s.post('/gewissen', { aktion: 'zu_viel', strom: 2 });
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.deepEqual([r.j.stand[0].strom, r.j.stand[0].gewissen, r.j.stand[0].urteil], [2, 72, 'ueberfaellig']);
  for (const [d, code, feld] of [[{ aktion: 'rolle', strom: 2, rolle: 'solo' }, 400, 'rolle'], [{ aktion: 'rolle', strom: 4, rolle: 'lead' }, 400, 'strom'],
    [{ aktion: 'faktor', wert: 9 }, 400, 'faktor'], [{ aktion: 'zu_viel', strom: 6 }, 409, 'strom_still'], [{ aktion: 'stand' }, 400, 'aktion'], [{}, 400, 'aktion']]) {
    r = await s.post('/gewissen', d);
    assert.deepEqual([r.code, r.j.fehler], [code, feld], JSON.stringify([d, r]));
  }
  r = await s.post('/gewissen', { aktion: 'gelobt' }, { 'x-djk-aktion': 'zu_viel' });
  assert.deepEqual([r.code, r.j.fehler], [403, 'aktion_passt_nicht']);
});

test('W3a: the stream write says in its LAST hint that another stream is overdue, the highest only; the stream itself and silence get none', T, async (t) => {
  const s = await live(t, 'gw5', 35);
  s.bar(1);
  // c3, not c2: a low note on the kick's steps would add the step map hint of the same write (wave 26 V3), which is not the subject here
  await s.schreib(2, 'note("c3 c3")');
  await s.schreib(3, 'note("c4*4")');
  s.bar(5);
  assert.deepEqual((await s.schreib(1, 's("bd*4")')).hinweise, [], 'nothing is overdue yet');
  s.bar(90);   // 2: 89 x 1.0 x 1.5 = 133; 3: 89 x 1.5 x 1.5 = 200 (the figure, the default role of stream 3); 1: 85 x 0.4 x 1.5 = 51
  const h = (await s.schreib(1, 's("bd*8")')).hinweise;
  // wave 28 S1: the write also replaces the kick that played for 85 bars, so its hint comes first and the counter's hint stays the LAST one
  assert.equal(h.length, 2, JSON.stringify(h));
  assert.match(h[0], /^stream 1 played this material for 85 bars: the write replaces it at the next bar/);
  assert.match(h[1], /^stream 3 \(figur\) has played the same material for 89 bars \(200\): its turn before a new colour; /);
  assert.deepEqual((await s.schreib(3, 'note("c4*8")')).hinweise.filter((x) => /^stream 3 \(/.test(x)), [], 'the stream that is written is not named');
  assert.deepEqual((await s.schreib(2, 'note("c3 e3")')).hinweise.filter((x) => /^stream 3 \(/.test(x)), [], 'stream 3 was just changed: nothing overdue is left');
  assert.deepEqual((await s.schreib(1, 'silence')).hinweise, [], 'a silence write gets no hint');
});

test('W3a: after the hint of wave 25, never before it', T, async (t) => {
  const s = await live(t, 'gw6', 36);
  s.bar(1);
  await s.schreib(2, 'note("c2 c2")');
  s.bar(80);
  await s.post('/gewissen', { aktion: 'zu_viel', strom: 2 });
  const h = (await s.schreib(6, 'note("c3*4")')).hinweise;
  assert.equal(h.length, 2, JSON.stringify(h));
  assert.match(h[0], /^stream 6 has no instrument: nothing will sound/);
  assert.match(h[1], /^stream 2 \(bass\) has played the same material/);
});

// W28 U1: the page's menu on the stream strips is the human's hand. Its POSTs carry no agent header, so the stop of the agent (Stop Cypher) that holds
// every agent write does not touch them; the same body with the agent header is refused.
test('W28 U1: the human words of the page menu are accepted while the agent is stopped, the agent\'s own are not', T, async (t) => {
  const s = await live(t, 'gw6', 36);
  s.bar(1);
  await s.schreib(2, 'note("c2 c2")');
  s.bar(41);
  s.o.handBremse = true;   // what Stop Cypher sets: agent writes answer 409 ki_gestoppt
  for (const d of [{ aktion: 'gelobt' }, { aktion: 'zu_viel', strom: 2 }, { aktion: 'rolle', strom: 2, rolle: 'lead' }]) {
    const r = await s.post('/gewissen', d);   // the page: no x-djk-quelle
    assert.equal(r.code, 200, JSON.stringify([d, r]));
  }
  const agent = await s.post('/gewissen', { aktion: 'gelobt' }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([agent.code, agent.j.fehler], [409, 'ki_gestoppt']);
});
