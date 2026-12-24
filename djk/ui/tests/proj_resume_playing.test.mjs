// A core restart keeps no launched cell and no running transport: the page server starts both again on the new core (machines, loop decks,
// SEQ decks stayed silent until somebody pressed PLAY again).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { pruefKontext, warteBis } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';
import { stapel } from './support/media_library.mjs';

const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));

async function setUp(t) {
  let gate = null, openGate = () => {};
  t.after(() => openGate());   // a failed assertion must not leave the restore waiting: closing the session waits for it
  const k = pruefKontext({ quittung: (a) => (a === '/k/arr/laden' && gate ? gate : { status: 3, grund: '' }) });
  // the new core takes its time with the playback: everything the test does before `open()` happens while the restore runs;
  // open(error) is a core that died meanwhile: the running restore fails there
  k.hold = () => {
    gate = new Promise((r, no) => { openGate = (error) => { gate = null; if (error) no(error); else r({ status: 3, grund: '' }); }; });
    return (error) => openGate(error);
  };
  const d = tmpOrdner(t, 'djk-resume-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30 });
  t.after(() => b.sitzung.schliesse());
  const s = b.sitzung;
  const open = await s.liveOeffnen('andreas');
  assert.equal(open.code, 200);
  const r = await s.aendern({ rev: s.offen.projekt.rev, label: 'two tracks', befehle: [{ befehl: 'spur_neu', art: 'instrument' }, { befehl: 'spur_neu', art: 'instrument' }] }, 'andreas');
  assert.equal(r.code, 200);
  const ids = s.offen.projekt.spuren.slice(-2).map((x) => x.id);
  s.ereignis('/k/willkommen', { generation: 1 });
  s.ereignis('/uhr', { beat: 66, bpm: 128 });
  return { k, s, ids };
}
const cell = (spur, zelle, wartend = -1) => ({ spur, zelle, verwaist: 0, ab_beat: 64, versatz_beats: 0, wartend, wartend_ab: wartend > 0 ? 68 : 0 });
const restart = (s, generation, beat) => {
  s.ereignis('/e/neustart', { generation });
  s.ereignis('/k/willkommen', { generation });
  s.ereignis('/uhr', { beat, bpm: 128 });
};

test('cells that sounded or waited start again on the next bar after a core restart', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  s.ereignis('/zustand/zelle', cell(ids[1], 0, 3));   // a launch that still waits
  k.leere();
  restart(s, 2, 101.5);
  assert.ok(await warteBis(() => k.an('/k/arr/zelle_start').length === 2, 1500), 'both cells are launched again');
  assert.deepEqual(k.an('/k/arr/zelle_start').map((x) => [x.felder.spur, x.felder.zelle, x.felder.ab_beat]), [[ids[0], 2, 104], [ids[1], 3, 104]]);
  const order = k.gesendet.map((x) => x.adresse);
  assert.ok(order.indexOf('/k/arr/laden') < order.indexOf('/k/arr/zelle_start'), 'the new core has the playback first');
  assert.equal(k.an('/k/arr/start').length, 0, 'the transport stood: it stays');
});

test('a running transport of the live set starts again, a stopped cell does not', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  s.ereignis('/zustand/zelle', cell(ids[0], 0));   // stopped before the restart
  s.ereignis('/zustand/arr', { nr: 1, status: 2, loop_an: 1, projekt_beat: 3, ursprung_sample: 0, start_beat: 0, metronom_an: 0 });
  k.leere();
  restart(s, 2, 101.5);
  assert.ok(await warteBis(() => k.an('/k/arr/start').length === 1, 1500), 'the transport starts again');
  assert.deepEqual([k.an('/k/arr/start')[0].felder.start_beat, k.an('/k/arr/start')[0].felder.quant], [0, 2]);
  await schlaf(30);
  assert.equal(k.an('/k/arr/zelle_start').length, 0);
});

test('the braked start of a crash loop (lower generation) brings nothing back', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/e/neustart', { generation: 3 });
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  s.ereignis('/k/willkommen', { generation: 0 });
  k.leere();
  restart(s, 1, 10);
  await schlaf(150);
  assert.equal(k.an('/k/arr/zelle_start').length, 0);
});

const running = { nr: 1, status: 2, loop_an: 1, projekt_beat: 3, ursprung_sample: 0, start_beat: 0, metronom_an: 0 };

test('a stop ordered while the new core is being restored wins, from the page and from a controller', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  s.ereignis('/zustand/zelle', cell(ids[1], 1));
  s.ereignis('/zustand/arr', running);
  k.leere();
  const open = k.hold();
  restart(s, 2, 101.5);
  assert.ok(await warteBis(() => k.an('/k/arr/laden').length === 1, 1500));
  s.playMemory.sent('/k/arr/zelle_stopp', { spur: ids[0], ab_beat: 104 });   // the STOP of the page
  s.playMemory.sent('/k/arr/stopp', { quant: 0 });
  s.ereignis('/zustand/zelle', cell(ids[1], 0, 0));                          // a controller stops at the core: it reports a waiting stop
  open();
  await schlaf(150);
  assert.equal(k.an('/k/arr/zelle_start').length, 0, 'nothing somebody stopped starts again');
  assert.equal(k.an('/k/arr/start').length, 0, 'nor the transport');
});

test('a second restart while the first is being restored brings everything back once', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  s.ereignis('/zustand/arr', running);
  k.leere();
  const open = k.hold();
  restart(s, 2, 101.5);
  assert.ok(await warteBis(() => k.an('/k/arr/laden').length === 1, 1500));
  restart(s, 3, 117.5);
  open(new Error('the core is gone'));
  assert.ok(await warteBis(() => k.an('/k/arr/start').length === 1, 1500), 'the transport comes back');
  await schlaf(150);
  assert.deepEqual(k.an('/k/arr/zelle_start').map((x) => [x.felder.spur, x.felder.zelle, x.felder.ab_beat]), [[ids[0], 2, 120]]);
  assert.equal(k.an('/k/arr/start').length, 1);
});

test('a restart right after the restore, before the new core reported the cells, still knows them', async (t) => {
  const { k, s, ids } = await setUp(t);
  s.ereignis('/zustand/zelle', cell(ids[0], 2));
  k.leere();
  restart(s, 2, 101.5);
  assert.ok(await warteBis(() => k.protokoll.some((z) => z.typ === 'proj_neustart'), 1500));
  k.leere();
  restart(s, 3, 117.5);
  assert.ok(await warteBis(() => k.an('/k/arr/zelle_start').length === 1, 1500));
});

test('every command of the page server to the core reaches the play memory', async (t) => {
  const { o } = await stapel(t);
  const m = o.proj.sitzung.playMemory;
  // no await in here: no word of the stand-in core can come in between
  m.take('/k/willkommen', { generation: 41 });
  m.take('/zustand/zelle', cell('s1', 2));
  m.take('/zustand/zelle', cell('s2', 1));
  m.take('/e/neustart', { generation: 42 });
  o.kern.sende('/k/arr/zelle_stopp', { id: 9001, quelle: 'andreas', spur: 's1', ab_beat: 8 });
  assert.deepEqual([...m.claim(42).cells.keys()], ['s2']);
});
