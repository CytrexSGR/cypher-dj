// Channel export (POST /loopdeck/mitschnitt): the server queue in front of the one loop recorder of the core. The core side (send, receipts, events) is a double:
// every command is recorded and answered by the test; the live container is the real proj session. The recorder's /e/mitschnitt is simulated by writing the
// loop into the library (as the core does) and feeding the event to the area.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ldAufbau, schreibeLoop } from './support/loopdeck_write.mjs';
import { LOOP_NAME, leseLoops } from '../loops.ts';
import { MAX_OFFEN } from '../areas/live/channel_export.ts';

const SHA = 'a'.repeat(64);
const Z = (extra = {}) => ({ name: 'Loop', farbe: 3, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: 0, ...extra });

async function aufbau(t) {
  const z = await ldAufbau(t, { deck: true });
  const kern = { gesendet: [], id: 2000, status: () => ({ status: 1, grund: '' }) };
  const verteilt = [];
  z.ctx.sende = (adresse, felder) => { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; };
  z.ctx.warteQuittung = async (id) => kern.status(kern.gesendet.find((g) => g.id === id));
  z.ctx.verteile = (e) => verteilt.push(e);
  z.ctx.kiGestoppt = () => false;
  z.ctx.quelle = () => 'andreas';
  z.bereich.ereignis('/uhr', { beat: 10.5, bpm: 120 });
  const recs = () => kern.gesendet.filter((g) => g.adresse === '/k/loop/rec');
  const druck = (quelle, track, beats = 4, wer = 'andreas', mehr = {}) => z.bereich.mitschnitt({ track, quelle, beats, ...mehr }, wer);
  const stand = () => z.bereich.mitschnittStand().j;
  // the core ends a recording: the loop folder appears, then /e/mitschnitt
  const ende = (rec, status = 0, schreibe = true) => {
    if (schreibe && status === 0) schreibeLoop(z.loops, rec.felder.name, rec.felder.beats);
    z.bereich.ereignis('/e/mitschnitt', { name: rec.felder.name, beats: rec.felder.beats, status, ab_beat: 12 });
  };
  const bis = async (f, was = 'condition') => {
    for (let i = 0; i < 300; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 10)); }
    assert.fail(`timeout: ${was}`);
  };
  const fuelle = async (spur, n) => {
    const s = z.spuren()[spur - 1];
    await z.aendern(Array.from({ length: n }, (_, i) => ({ befehl: 'zelle_setzen', spur_id: s.id, index: i + 1, zelle: Z({ name: `f${i + 1}` }) })));
  };
  return { ...z, kern, verteilt, recs, druck, stand, ende, bis, fuelle };
}

test('full track refuses before recording', async (t) => {
  const z = await aufbau(t);
  await z.fuelle(2, 8);
  const a = await z.druck('container/1', 2);
  assert.deepEqual([a.code, a.j.ok, a.j.grund], [409, false, 'deck_voll']);
  assert.equal(z.recs().length, 0, 'nothing was sent to the recorder');
  assert.deepEqual(z.stand().auftraege, []);
});

test('queued press reserves the last cell', async (t) => {
  const z = await aufbau(t);
  await z.fuelle(2, 7);
  const a = await z.druck('container/1', 2);
  assert.deepEqual([a.code, a.j.ok], [200, true], JSON.stringify(a.j));
  const b = await z.druck('master', 2);
  assert.deepEqual([b.code, b.j.grund], [409, 'deck_voll'], 'the one empty cell is already promised to the first press');
  const c = await z.druck('master', 3);   // another track is free
  assert.equal(c.code, 200);
});

test('second press waits for the recorder', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/1', 1, 4, 'cypher');
  const b = await z.druck('master', 1, 2, 'andreas');   // the same track: the second press waits for the first
  assert.deepEqual([a.code, a.j.ok, a.j.auftrag.zustand], [200, true, 'wartet']);
  assert.equal(b.code, 200);
  await z.bis(() => z.recs().length === 1, 'first /k/loop/rec');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.recs().length, 1, 'one recording per track at a time');
  const r1 = z.recs()[0].felder;
  assert.equal(r1.abgriff, 'container/1/vor_fader', 'a container is tapped in front of its fader by default');
  assert.equal(r1.quelle, 'cypher', 'the sender of the press, not the one of the event hook');
  assert.equal(r1.beats, 4);
  assert.match(r1.name, /^ka-\d{6}-\d+$/);
  assert.ok(LOOP_NAME.test(r1.name), 'the name fits the loop name rule');
  const s1 = z.stand().auftraege;
  assert.deepEqual(s1.map((x) => x.zustand), ['laeuft', 'wartet']);
  assert.equal(s1[0].ab_beat, 12, 'ceil(10.5 / 4) * 4');
  z.ende(z.recs()[0]);
  await z.bis(() => z.recs().length === 2, 'second /k/loop/rec');
  const c = z.zelle(1, 1);
  assert.ok(c, 'cell L1 track 1 is set');
  assert.equal(c.name, 'A TRACK 4 beats', 'source and length, not the helper name');
  assert.equal(c.beats, 4);
  const r2 = z.recs()[1].felder;
  assert.deepEqual([r2.abgriff, r2.quelle, r2.beats], ['master', 'andreas', 2]);
  z.ende(z.recs()[1]);
  await z.bis(() => z.stand().auftraege.length === 0, 'queue empty');
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export');
  assert.ok(sse.some((e) => e.f.auftraege.some((x) => x.id === s1[0].id && x.zustand === 'fertig' && x.zelle === 1)), 'fertig goes out once with the cell');
  assert.deepEqual(sse.at(-1).f.auftraege.map((x) => x.zustand), ['fertig'], 'the last event carries the finished order, the list is empty afterwards');
});

test('overlap keeps the order waiting', async (t) => {
  const z = await aufbau(t);
  let erste = true;
  z.kern.status = () => { if (erste) { erste = false; return { status: 6, grund: 'ueberlappung' }; } return { status: 1, grund: '' }; };
  const a = await z.druck('container/2', 1);
  assert.equal(a.code, 200);
  await z.bis(() => z.recs().length === 1, 'first send');
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(z.stand().auftraege.map((x) => x.zustand), ['wartet']);
  await z.druck('master', 1);   // a new press on the same track queues behind the parked order and does not resend it
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.recs().length, 1);
  z.bereich.ereignis('/e/mitschnitt', { name: 'somebody-else', beats: 4, status: 0, ab_beat: 8 });   // any name
  await z.bis(() => z.recs().length === 2, 'resend after a foreign /e/mitschnitt');
  assert.equal(z.recs()[1].felder.name, z.recs()[0].felder.name, 'the same order is sent again');
  assert.equal(z.stand().auftraege[0].zustand, 'laeuft');
});

test('another refusal of the core fails the order with its reason and the next one starts', async (t) => {
  const z = await aufbau(t);
  let erste = true;
  z.kern.status = () => { if (erste) { erste = false; return { status: 6, grund: 'ki_gestoppt' }; } return { status: 1, grund: '' }; };
  await z.druck('container/1', 1);
  await z.druck('container/2', 1);
  await z.bis(() => z.recs().length === 2, 'second order sent');
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege);
  assert.ok(sse.some((x) => x.zustand === 'gescheitert' && x.grund === 'ki_gestoppt'));
  assert.deepEqual(z.stand().auftraege.map((x) => [x.quelle, x.zustand]), [['container/2', 'laeuft']]);
});

test('a new take is named by source and length, repeats are numbered; the library keeps the technical name', async (t) => {
  const z = await aufbau(t);
  const nimm = async (quelle, track, beats) => {
    const vorher = z.recs().length;
    await z.druck(quelle, track, beats);
    await z.bis(() => z.recs().length === vorher + 1);
    z.ende(z.recs().at(-1));
    await z.bis(() => z.stand().auftraege.length === 0);
  };
  await nimm('container/1', 1, 4);
  await nimm('container/1', 2, 4);
  await nimm('master', 3, 1);
  await nimm('container/1', 4, 4);
  assert.deepEqual([1, 2, 3, 4].map((sp) => z.zelle(sp, 1).name), ['A TRACK 4 beats', 'A TRACK 4 beats 2', 'Master 1 beat', 'A TRACK 4 beats 3']);
  const eintrag = leseLoops(z.loops).find((l) => l.name === z.recs()[1].felder.name);
  assert.equal(eintrag.titel, 'A TRACK 4 beats 2');
  const fertig = z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege).filter((x) => x.zustand === 'fertig');
  assert.deepEqual(fertig.map((x) => x.titel), ['A TRACK 4 beats', 'A TRACK 4 beats 2', 'Master 1 beat', 'A TRACK 4 beats 3']);
});

test('one-beat take lands', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/3', 4, 1);
  assert.equal(a.code, 200, JSON.stringify(a.j));
  await z.bis(() => z.recs().length === 1);
  assert.equal(z.recs()[0].felder.beats, 1);
  z.ende(z.recs()[0]);
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.equal(z.zelle(4, 1).beats, 1);
});

test('a failed load keeps the loop in the library and starts the next order', async (t) => {
  const z = await aufbau(t);
  await z.druck('container/1', 1);
  await z.druck('container/2', 1);
  await z.bis(() => z.recs().length === 1);
  z.ende(z.recs()[0], 0, false);   // the core says fertig but the library has no such loop: quelle_unbekannt
  await z.bis(() => z.recs().length === 2, 'next order after the failure');
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege);
  assert.ok(sse.some((x) => x.zustand === 'gescheitert' && x.grund === 'quelle_unbekannt'));
  // status 1 of the core: mitschnitt_gescheitert
  z.ende(z.recs()[1], 1);
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.ok(z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege).some((x) => x.zustand === 'gescheitert' && x.grund === 'mitschnitt_gescheitert'));
});

test('restart fails all', async (t) => {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  await z.druck('container/1', 1);
  await z.druck('master', 1);   // behind the first on the same track
  await z.bis(() => z.recs().length === 1);
  z.verteilt.length = 0;
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export');
  assert.equal(sse.length, 1);
  assert.deepEqual(sse[0].f.auftraege.map((x) => [x.zustand, x.grund]), [['gescheitert', 'neustart'], ['gescheitert', 'neustart']]);
  assert.deepEqual(z.stand().auftraege, []);
  z.bereich.ereignis('/e/neustart', { generation: 2 });   // the same generation again is no restart
  assert.equal(z.verteilt.filter((e) => e.a === 'kanal_export').length, 1);
});

test('same press twice is one order', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/1', 1);
  const b = await z.druck('container/1', 1, 8);
  assert.equal(b.code, 200);
  assert.equal(b.j.auftrag.id, a.j.auftrag.id);
  assert.equal(z.stand().auftraege.length, 1);
  await z.bis(() => z.recs().length === 1);
  const c = await z.druck('container/1', 1);   // now it runs: still the same order
  assert.equal(c.j.auftrag.id, a.j.auftrag.id);
  assert.equal(c.j.auftrag.zustand, 'laeuft');
  assert.equal(z.recs().length, 1);
});

test('bad source 400', async (t) => {
  const z = await aufbau(t);
  for (const q of ['strom1', 'strom_summe', 'container/10', 'container/0', 'container/1/vor_fader', '', 7, null, undefined]) {
    const a = await z.bereich.mitschnitt({ track: 1, quelle: q, beats: 4 }, 'andreas');
    assert.deepEqual([a.code, a.j.grund], [400, 'unbekannte_quelle'], String(q));
  }
  assert.equal(z.recs().length, 0);
  for (const d of [{ track: 9 }, { track: 0 }, { track: 1.5 }, {}, { track: 1, extra: 1 }, { deck: 1, spur: 1 }, { spur: 1 }, { track: 1, deck: 1 }]) {
    const a = await z.bereich.mitschnitt({ quelle: 'master', beats: 4, ...d }, 'andreas');
    assert.equal(a.code, 400, JSON.stringify(d));
    assert.ok(['argument_ungueltig', 'argument_unbekannt'].includes(a.j.grund), JSON.stringify(d));
  }
});

test('beats outside the meter list 400', async (t) => {
  const z = await aufbau(t);
  for (const b of [3, 65, 96, -1, 1.5, '4', undefined]) {
    const a = await z.bereich.mitschnitt({ track: 1, quelle: 'master', beats: b }, 'andreas');
    assert.deepEqual([a.code, a.j.grund], [400, 'unbekannte_beats'], String(b));
  }
  assert.equal(z.recs().length, 0);
});

test('ninth open order 409 warteschlange_voll', async (t) => {
  const z = await aufbau(t);
  for (const q of ['container/1', 'container/2']) for (let s = 1; s <= 4; s++) assert.equal((await z.druck(q, s)).code, 200);
  assert.equal(z.stand().auftraege.length, 8);
  const a = await z.druck('container/3', 1);
  assert.deepEqual([a.code, a.j.grund], [409, 'warteschlange_voll']);
  const b = await z.druck('container/1', 1);   // the same combination is still answered with its order
  assert.equal(b.code, 200);
});

test('a project that is not the live container is 409 projekt_offen and nothing is sent', async (t) => {
  const z = await aufbau(t);
  z.o.fremd = true;
  const a = await z.druck('master', 1);
  assert.deepEqual([a.code, a.j.grund], [409, 'projekt_offen']);
  assert.equal(z.recs().length, 0);
});

test('belegt', async (t) => {
  const z = await aufbau(t);
  assert.equal(z.stand().belegt, false);
  z.bereich.kanalExport.fremd('x');
  assert.equal(z.stand().belegt, true);
  assert.ok(z.verteilt.some((e) => e.a === 'kanal_export' && e.f.belegt === true), 'the change is announced');
  z.bereich.ereignis('/e/mitschnitt', { name: 'x', beats: 4, status: 0, ab_beat: 0 });
  assert.equal(z.stand().belegt, false);
});

test('the routes exist', async (t) => {
  const z = await aufbau(t);
  const r = z.bereich.routen().filter((x) => x.pfad === '/loopdeck/mitschnitt').map((x) => [x.methode, x.schutz]);
  assert.deepEqual(r.sort(), [['GET', 'offen'], ['POST', 'fremdePost']]);
  const e = z.bereich.routen().filter((x) => x.pfad === '/loopdeck/mitschnitt_ende').map((x) => [x.methode, x.schutz]);
  assert.deepEqual(e, [['POST', 'fremdePost']]);
});

// ---- group review ---------------------------------------------------------------------------------------------------------------------------

test('a foreign /e/mitschnitt between receipt 6 and the poll does not park the order for good', async (t) => {
  const z = await aufbau(t);
  let erste = true;
  // the real order of events: the core refuses (6), the poll of warteQuittung reads that 30 ms later, the foreign recording ends after 10 ms
  z.ctx.warteQuittung = async (id) => {
    const r = erste ? { status: 6, grund: 'ueberlappung' } : { status: 1, grund: '' };
    if (erste) { erste = false; await new Promise((res) => setTimeout(res, 30)); }
    return r;
  };
  await z.druck('container/1', 1);
  await z.bis(() => z.recs().length === 1, 'first send');
  await new Promise((r) => setTimeout(r, 10));
  z.bereich.ereignis('/e/mitschnitt', { name: 'somebody-else', beats: 4, status: 0, ab_beat: 8 });
  await z.bis(() => z.recs().length === 2, 'second send although the free event came before the receipt was read');
  assert.equal(z.recs()[1].felder.name, z.recs()[0].felder.name);
  assert.equal(z.stand().auftraege[0].zustand, 'laeuft');
});

test('restart in the order the core sends it: willkommen carries the new generation, /e/neustart repeats it', async (t) => {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  await z.druck('container/1', 1);
  await z.druck('master', 1);   // behind the first on the same track
  await z.bis(() => z.recs().length === 1);
  z.verteilt.length = 0;
  z.bereich.ereignis('/k/willkommen', { generation: 2 });
  z.bereich.ereignis('/e/neustart', { generation: 2 });
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export');
  assert.equal(sse.length, 1);
  assert.deepEqual(sse[0].f.auftraege.map((x) => [x.zustand, x.grund]), [['gescheitert', 'neustart'], ['gescheitert', 'neustart']]);
  assert.deepEqual(z.stand().auftraege, []);
});

test('a subscriber that joins a running core (same generation) fails nothing', async (t) => {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/e/neustart', { generation: 1 });
  await z.druck('container/1', 1);
  await z.bis(() => z.recs().length === 1);
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  z.bereich.ereignis('/e/neustart', { generation: 1 });
  assert.deepEqual(z.stand().auftraege.map((x) => x.zustand), ['laeuft']);
});

test('project change between press and the end of the recording: failed, nothing lands in the new project', async (t) => {
  const z = await aufbau(t);
  await z.druck('container/1', 1);
  await z.bis(() => z.recs().length === 1);
  const rec = z.recs()[0];
  z.o.slug = 'another-project';
  z.ende(rec);
  await z.bis(() => z.stand().auftraege.length === 0, 'order left the list');
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege);
  assert.ok(sse.some((x) => x.zustand === 'gescheitert' && x.grund === 'projekt_gewechselt'), JSON.stringify(sse));
  assert.equal(z.zelle(1, 1), null, 'no cell in the new project');
});

test('project change while orders wait: the queue fails them before it sends', async (t) => {
  const z = await aufbau(t);
  await z.druck('container/1', 1);
  await z.druck('container/2', 1);
  await z.bis(() => z.recs().length === 1);
  z.o.slug = 'another-project';
  z.ende(z.recs()[0]);   // the end event pumps the queue; the second order belongs to the old project
  await z.bis(() => z.stand().auftraege.length === 0, 'both orders are gone');
  assert.equal(z.recs().length, 1, 'the second order was never sent');
  assert.equal(z.zelle(1, 1), null);
  assert.equal(z.zelle(1, 2), null);
});

test('POST /loop rec marks the recorder as taken (belegt) and frees it again on a refusal', async (t) => {
  const z = await aufbau(t);
  const { loopRec } = await import('../areas/live/loop_wave.ts');
  const lauf = (status) => {
    const antwort = {};
    const dies = { id: 0, gesendet: 0, proTakt: () => 4, quelle: () => 'andreas', proj: { zugang: z.bereichZugang },
      kern: { sende: () => {} }, warteQuittung: async () => ({ status }), json: (a, code, j) => { antwort.code = code; antwort.j = j; } };
    return loopRec.call(dies, { aktion: 'rec', beats: 4, name: 'frei-1' }, {}).then(() => antwort);
  };
  assert.equal(z.stand().belegt, false);
  assert.equal((await lauf(1)).code, 200);
  assert.equal(z.stand().belegt, true, 'a recording through /loop is known to the queue');
  z.bereich.ereignis('/e/mitschnitt', { name: 'frei-1', beats: 4, status: 0, ab_beat: 8 });
  assert.equal(z.stand().belegt, false);
  await lauf(6);
  assert.equal(z.stand().belegt, false, 'refused: no recording runs');
});

// a core without continuation starts at generation 0 and sends only /k/willkommen (no /e/neustart): the falling sample counter is the restart
async function mitAuftrag(t) {
  const z = await aufbau(t);
  z.bereich.ereignis('/k/willkommen', { generation: 0, sample: 480000, protokoll: 1, kern_version: 'k1' });
  await z.druck('container/1', 1);
  await z.druck('master', 1);
  await z.bis(() => z.recs().length === 1);
  z.verteilt.length = 0;
  return z;
}
const scheitert = (z) => z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege.map((x) => [x.zustand, x.grund]));

test('generation 0 restart: a /k/willkommen with a falling sample counter releases the queue like /e/neustart', async (t) => {
  const z = await mitAuftrag(t);
  z.bereich.ereignis('/k/willkommen', { generation: 0, sample: 4800, protokoll: 1, kern_version: 'k1' });
  assert.deepEqual(scheitert(z), [['gescheitert', 'neustart'], ['gescheitert', 'neustart']]);
  assert.deepEqual(z.stand().auftraege, []);
});

test('generation 0 restart: another kern_version or protokoll in /k/willkommen is a restart as well', async (t) => {
  for (const neu of [{ kern_version: 'k2' }, { protokoll: 2 }]) {
    const z = await mitAuftrag(t);
    z.bereich.ereignis('/k/willkommen', { generation: 0, sample: 480000 + 96000, protokoll: 1, kern_version: 'k1', ...neu });
    assert.equal(scheitert(z).length, 2, JSON.stringify(neu));
    assert.deepEqual(z.stand().auftraege, []);
  }
});

test('a normal willkommen sequence (growing sample, same version) fails nothing', async (t) => {
  const z = await mitAuftrag(t);
  for (const sample of [480000 + 96000, 480000 + 192000, 480000 + 192000]) z.bereich.ereignis('/k/willkommen', { generation: 0, sample, protokoll: 1, kern_version: 'k1' });
  assert.deepEqual(scheitert(z), []);
  assert.deepEqual(z.stand().auftraege.map((x) => x.zustand), ['laeuft', 'wartet']);
});

// ---- recorder pool: eight at once, one per track (R-P1) -------------------------------------------------------------------------------------

test('two orders on two tracks run at once and land in their own tracks', async (t) => {
  const z = await aufbau(t);
  await z.druck('container/1', 1);
  await z.druck('container/2', 2);
  await z.bis(() => z.recs().length === 2, 'both sent without waiting for the first');
  assert.deepEqual(z.stand().auftraege.map((x) => x.zustand), ['laeuft', 'laeuft']);
  z.ende(z.recs()[1]);   // the second recording ends first: order of ends does not matter
  await z.bis(() => z.zelle(2, 1) !== null, 'track 2 got its loop');
  assert.equal(z.zelle(1, 1), null, 'track 1 is still recording');
  z.ende(z.recs()[0]);
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.match(z.zelle(1, 1).name, /^A .*4 beats$/);
  assert.match(z.zelle(2, 1).name, /^B .*4 beats$/);});

test('a third press on a busy track waits while other tracks keep running', async (t) => {
  const z = await aufbau(t);
  await z.druck('container/1', 1);
  await z.druck('container/2', 2);
  await z.druck('master', 1, 2);   // track 1 is busy
  await z.bis(() => z.recs().length === 2);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.recs().length, 2, 'the third order waits');
  assert.deepEqual(z.stand().auftraege.map((x) => x.zustand), ['laeuft', 'laeuft', 'wartet']);
  z.ende(z.recs()[1]);   // another track ends: the third still waits
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.recs().length, 2);
  z.ende(z.recs()[0]);   // its own track ends: it starts
  await z.bis(() => z.recs().length === 3, 'third order sent after its track was free');
  assert.equal(z.recs()[2].felder.abgriff, 'master');
});

test('eight orders on eight tracks are all sent at once', async (t) => {
  const z = await aufbau(t);
  // one order per track, as many as the queue holds open: every track of the player is one of them
  for (let i = 0; i < MAX_OFFEN; i++) assert.equal((await z.druck('container/1', 1 + i)).code, 200);
  await z.bis(() => z.recs().length === MAX_OFFEN, 'every order sent without waiting');
  assert.deepEqual([...new Set(z.stand().auftraege.map((x) => x.zustand))], ['laeuft']);
});

test('a refusal of one order does not stop the others', async (t) => {
  const z = await aufbau(t);
  z.kern.status = (g) => (g.felder.abgriff === 'container/2/vor_fader' ? { status: 6, grund: 'zu_lang' } : { status: 1, grund: '' });
  await z.druck('container/1', 1);
  await z.druck('container/2', 2);
  await z.druck('container/3', 3);
  await z.bis(() => z.stand().auftraege.map((x) => x.zustand).join() === 'laeuft,laeuft');
  const sse = z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege);
  assert.ok(sse.some((x) => x.zustand === 'gescheitert' && x.grund === 'zu_lang'));
});

// ---- tap point (R-P2) ---------------------------------------------------------------------------------------------------------------------

test('abgriff: containers default to vor_fader, hinter_fader keeps the old tap, the master only hinter_fader', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.druck('container/1', 1)).code, 200);
  assert.equal((await z.druck('container/2', 2, 4, 'andreas', { abgriff: 'hinter_fader' })).code, 200);
  assert.equal((await z.druck('container/3', 3, 4, 'andreas', { abgriff: 'vor_fader' })).code, 200);
  assert.equal((await z.druck('master', 4)).code, 200);
  await z.bis(() => z.recs().length === 4);
  assert.deepEqual(z.recs().map((r) => r.felder.abgriff), ['container/1/vor_fader', 'container/2', 'container/3/vor_fader', 'master']);
  assert.deepEqual(z.stand().auftraege.map((x) => x.abgriff), ['vor_fader', 'hinter_fader', 'vor_fader', 'hinter_fader'], 'the order view names the tap point');
  const m = await z.druck('master', 5, 4,'andreas', { abgriff: 'hinter_fader' });
  assert.equal(m.code, 200);
});

test('abgriff: the master in front of a fader and unknown values are 400 and nothing is sent', async (t) => {
  const z = await aufbau(t);
  for (const [q, ab] of [['master', 'vor_fader'], ['container/1', 'summe'], ['container/1', ''], ['container/1', 3], ['container/1', null]]) {
    const a = await z.druck(q, 1, 4,'andreas', { abgriff: ab });
    assert.deepEqual([a.code, a.j.grund], [400, 'unbekannter_abgriff'], `${q} ${ab}`);
  }
  assert.equal(z.recs().length, 0);
});

test('the same strip recorded in front of and behind the fader on one track is two orders', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/1', 1, 4, 'andreas', { abgriff: 'vor_fader' });
  const b = await z.druck('container/1', 1, 4, 'andreas', { abgriff: 'hinter_fader' });
  assert.notEqual(a.j.auftrag.id, b.j.auftrag.id);
  const c = await z.druck('container/1', 1, 4, 'andreas', { abgriff: 'vor_fader' });
  assert.equal(c.j.auftrag.id, a.j.auftrag.id, 'the same tap point is the same order');
});

// ---- lengths (R-P3) -----------------------------------------------------------------------------------------------------------------------

test('64 beats are taken in 4/4 and an open length (beats 0) is sent as 0', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.druck('container/1', 1, 64)).code, 200);
  assert.equal((await z.druck('container/2', 2, 0)).code, 200);
  await z.bis(() => z.recs().length === 2);
  assert.deepEqual(z.recs().map((r) => r.felder.beats), [64, 0]);
  const v = z.stand().auftraege;
  assert.equal(v[0].ab_beat, 64, 'ceil(10.5 / 64) * 64');
  assert.equal(v[1].ab_beat, 12, 'an open recording starts on the next bar');
});

test('an open recording starts on the next bar of the project meter (3/4)', async (t) => {
  const z = await aufbau(t);
  await z.aendern([{ befehl: 'taktart_setzen', taktart: [3, 4] }]);
  assert.equal((await z.druck('container/1', 1, 0)).code, 200);
  await z.bis(() => z.recs().length === 1);
  await z.bis(() => z.stand().auftraege[0].zustand === 'laeuft');
  assert.equal(z.stand().auftraege[0].ab_beat, 12, 'ceil(10.5 / 3) * 3');
  z.bereich.ereignis('/uhr', { beat: 13, bpm: 120 });
  assert.equal((await z.druck('container/2', 2, 0)).code, 200);
  await z.bis(() => z.stand().auftraege[1]?.zustand === 'laeuft');
  assert.equal(z.stand().auftraege[1].ab_beat, 15, 'the next bar of three beats, not the next multiple of four');
});

test('zu_lang from the core fails the order with that reason', async (t) => {
  const z = await aufbau(t);
  z.kern.status = () => ({ status: 6, grund: 'zu_lang' });
  await z.druck('master', 1, 64);
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.ok(z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege).some((x) => x.zustand === 'gescheitert' && x.grund === 'zu_lang'));
});

test('mitschnitt_ende ends an open recording by order id and the loop lands with the beats the core got', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/1', 1, 0);
  await z.bis(() => z.recs().length === 1);
  const e = await z.bereich.mitschnittEnde({ id: a.j.auftrag.id }, 'cypher');
  assert.deepEqual([e.code, e.j.ok], [200, true], JSON.stringify(e.j));
  const ende = z.kern.gesendet.filter((g) => g.adresse === '/k/loop/rec_ende');
  assert.equal(ende.length, 1);
  assert.deepEqual([ende[0].felder.quelle, ende[0].felder.name], ['cypher', z.recs()[0].felder.name]);
  schreibeLoop(z.loops, z.recs()[0].felder.name, 12);
  z.bereich.ereignis('/e/mitschnitt', { name: z.recs()[0].felder.name, beats: 12, status: 0, ab_beat: 12 });
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.equal(z.zelle(1, 1).beats, 12);
});

test('mitschnitt_ende refusals: unknown id, fixed length, not started, bad arguments, core refusal', async (t) => {
  const z = await aufbau(t);
  const u = await z.bereich.mitschnittEnde({ id: 99 }, 'andreas');
  assert.deepEqual([u.code, u.j.grund], [404, 'auftrag_unbekannt']);
  const fest = await z.druck('container/1', 1, 4);
  await z.bis(() => z.recs().length === 1);
  const f = await z.bereich.mitschnittEnde({ id: fest.j.auftrag.id }, 'andreas');
  assert.deepEqual([f.code, f.j.grund], [409, 'nicht_offen_lang']);
  const wartet = await z.druck('container/2', 1, 0);   // behind the fixed one on the same track
  const w = await z.bereich.mitschnittEnde({ id: wartet.j.auftrag.id }, 'andreas');
  assert.deepEqual([w.code, w.j.grund], [409, 'nicht_gestartet']);
  for (const d of [{}, { id: 'x' }, { id: 0 }, { id: 1.5 }]) {
    const a = await z.bereich.mitschnittEnde(d, 'andreas');
    assert.deepEqual([a.code, a.j.grund], [400, 'argument_ungueltig'], JSON.stringify(d));
  }
  const x = await z.bereich.mitschnittEnde({ id: 1, extra: 1 }, 'andreas');
  assert.deepEqual([x.code, x.j.grund], [400, 'argument_unbekannt']);
  assert.equal(z.kern.gesendet.filter((g) => g.adresse === '/k/loop/rec_ende').length, 0, 'nothing was sent for a refused call');
  // the core refuses: the answer carries its reason, the order keeps running
  const offen = await z.druck('container/3', 2, 0);
  await z.bis(() => z.recs().length === 2);
  z.kern.status = () => ({ status: 6, grund: 'ausserhalb_bereich' });
  const k = await z.bereich.mitschnittEnde({ id: offen.j.auftrag.id }, 'andreas');
  assert.deepEqual([k.code, k.j.grund], [409, 'ausserhalb_bereich']);
});

const gescheitert = (z) => z.verteilt.filter((e) => e.a === 'kanal_export').flatMap((e) => e.f.auftraege).filter((x) => x.zustand === 'gescheitert').map((x) => [x.id, x.grund]);

test('cancel of a running fixed recording: it leaves the list and the take the core still finishes lands in no cell', async (t) => {
  const z = await aufbau(t);
  await z.fuelle(1, 7);   // one empty cell: the cancelled order gives it back
  const a = await z.druck('container/1', 1, 16);
  await z.bis(() => z.stand().auftraege[0]?.zustand === 'laeuft');
  const e = await z.bereich.mitschnittEnde({ id: a.j.auftrag.id, cancel: true }, 'andreas');
  assert.deepEqual([e.code, e.j.ok], [200, true], JSON.stringify(e.j));
  assert.deepEqual(z.stand().auftraege, []);
  assert.deepEqual(gescheitert(z), [[a.j.auftrag.id, 'cancelled']]);
  assert.equal(z.kern.gesendet.filter((g) => g.adresse === '/k/loop/rec_ende').length, 0, 'the core has no stop for a fixed length');
  const wieder = await z.druck('container/1', 1, 4);
  assert.equal(wieder.code, 200, 'the reserved cell is free again');
  await z.bis(() => z.recs().length === 2);
  z.ende(z.recs()[0]);   // the core finishes the cancelled take
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.zelle(1, 8), null, 'the cancelled take lands nowhere');
  assert.equal(z.stand().auftraege[0].zustand, 'laeuft', 'the new order is untouched');
  z.ende(z.recs()[1]);
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.equal(z.zelle(1, 8).beats, 4);
});

test('cancel of a waiting order drops it unsent; of one whose receipt is still awaited, too', async (t) => {
  const z = await aufbau(t);
  let antworte;
  z.ctx.warteQuittung = () => new Promise((r) => { antworte = r; });
  const erste = await z.druck('container/1', 1, 4);
  const zweite = await z.druck('container/2', 1, 4);   // waits behind the first on the same track
  assert.equal((await z.bereich.mitschnittEnde({ id: zweite.j.auftrag.id, cancel: true }, 'andreas')).code, 200);
  await z.bis(() => antworte !== undefined);
  assert.equal((await z.bereich.mitschnittEnde({ id: erste.j.auftrag.id, cancel: true }, 'andreas')).code, 200);
  antworte({ status: 1, grund: '' });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(z.stand().auftraege, []);
  assert.equal(z.recs().length, 1, 'the second order was never sent');
  z.ende(z.recs()[0]);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(z.zelle(1, 1), null);
});

test('cancel refusals: already recorded, an open length, not a boolean', async (t) => {
  const z = await aufbau(t);
  const offen = await z.druck('container/1', 1, 0);
  await z.bis(() => z.stand().auftraege[0]?.zustand === 'laeuft');
  const o = await z.bereich.mitschnittEnde({ id: offen.j.auftrag.id, cancel: true }, 'andreas');
  assert.deepEqual([o.code, o.j.grund], [409, 'open_length'], 'an open recording is ended, not cancelled');
  const x = await z.bereich.mitschnittEnde({ id: offen.j.auftrag.id, cancel: 1 }, 'andreas');
  assert.deepEqual([x.code, x.j.grund], [400, 'argument_ungueltig']);
  const fest = await z.druck('container/2', 2, 4);
  await z.bis(() => z.recs().length === 2);
  z.ende(z.recs()[1]);   // the cell is being loaded now
  const s = await z.bereich.mitschnittEnde({ id: fest.j.auftrag.id, cancel: true }, 'andreas');
  assert.deepEqual([s.code, s.j.grund], [409, 'already_recorded']);
  await z.bis(() => z.zelle(2, 1) !== null, 'the take lands');
});

test('mitschnitt_ende before the recording began: the core cancels it (status 1) and the order fails with noch_nicht_begonnen', async (t) => {
  const z = await aufbau(t);
  const a = await z.druck('container/1', 1, 0);   // the clock stands at beat 10.5, the recording begins at beat 12
  await z.bis(() => z.recs().length === 1);
  const e = await z.bereich.mitschnittEnde({ id: a.j.auftrag.id }, 'andreas');
  assert.equal(e.code, 200);
  z.bereich.ereignis('/e/mitschnitt', { name: z.recs()[0].felder.name, beats: 0, status: 1, ab_beat: 12 });
  await z.bis(() => z.stand().auftraege.length === 0);
  assert.ok(z.verteilt.filter((x) => x.a === 'kanal_export').flatMap((x) => x.f.auftraege).some((x) => x.zustand === 'gescheitert' && x.grund === 'noch_nicht_begonnen'));
  assert.equal(z.zelle(1, 1), null, 'no loop landed');
});
