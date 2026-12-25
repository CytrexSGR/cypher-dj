// Groovebox plan 2 task 3: recording takes of a machine unit. The core side is a double (every command recorded, every receipt answered by the test); the clock
// is a parameter: the test calls uhr(beat) with a fixed wall clock, so the beat now is exactly the last one given. 120 bpm, one unit plays slot 1, a 16-step
// cell (4 beats), anchor 8: pass 0 = beats 8..12, the flush of a pass is due one beat before its end (11, 15, ...).
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { MaschinenAufnahme } from '../areas/live/machine_recording.ts';
import { ProjFehler } from '../areas/proj/session.ts';
import path from 'node:path';
import { Projekte } from '../project/storage.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }], ...extra });
const warte = (ms = 25) => new Promise((ok) => setTimeout(ok, ms));
const fehler = (a) => a.j.fehler;

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => false, quelle: () => 'andreas' };
  const verteilt = [];
  ctx.verteile = (e) => verteilt.push(e);
  const fokus = { id: null };   // the track that holds the controller focus
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => fokus.id });
  for (const n of ['neu', 'leeren', 'zelle', 'noten', 'note', 'aufnahme', 'aufnahmeZurueck', 'aufnahmeQuant', 'aufnahmeNachquant']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id)
    .sort((a, b) => a.nr - b.nr); };
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1,
    wartend_ab: 0, ...f });
  const noten = (sp = 1, slot = 1) => spuren()[sp - 1].mzellen[slot - 1].noten;
  const eintraege = async () => (await z.s.verlaufListe()).j;
  // a machine with unit 1 playing slot 1 (and slot 2 filled), the take armed
  const bereit = async (modus) => {
    assert.equal((await bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
    for (const slot of [1, 2]) assert.equal((await bereich.zelle({ platz: 1, spur: 1, slot, zelle: Z() }, 'andreas')).code, 200);
    uhr(8.5); zelleEv(1, { zelle: 1, ab_beat: 8 });
    const a = await bereich.aufnahme({ platz: 1, spur: 1, an: true, ...(modus ? { modus } : {}) }, 'andreas');
    assert.equal(a.code, 200, JSON.stringify(a.j));
  };
  const an = (beat, ton = 40, spur = 1) => { uhr(beat); return bereich.note({ platz: 1, spur, ton, vel: 100 }, 'andreas'); };
  const aus = (beat, ton = 40, spur = 1) => { uhr(beat); return bereich.note({ platz: 1, spur, ton, vel: 0 }, 'andreas'); };
  const gesendet = (adresse) => kern.gesendet.filter((g) => g.adresse === adresse);
  const ruhe = () => bereich.aufn.ruhe();   // waits for the queued flushes and undos, not for a time
  const undo = async () => { const r = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas'); assert.equal(r.code, 200, JSON.stringify(r.j)); };
  return { ...z, undo, fokus, ruhe, bereich, kern, verteilt, spuren, uhr, zelleEv, noten, eintraege, bereit, an, aus, gesendet };
}
const neue = (z, slot = 1) => z.noten(1, slot).filter((n) => n.ton === 40);

test('armed note is written once at the flush point', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const vor = (await z.eintraege()).length;
  assert.equal((await z.an(9.0)).j.aufgenommen, true);
  await z.aus(9.2);
  z.uhr(10.9); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor, 'nothing before the flush point');
  z.uhr(11.0); await z.ruhe();
  const liste = await z.eintraege();
  assert.equal(liste.length, vor + 1);
  assert.equal(liste.at(-1).label, 'Machine A: record unit 1');
  const n = neue(z);
  assert.equal(n.length, 1);
  assert.deepEqual([n[0].beat, n[0].laenge, n[0].vel], [1, 0.125, 100]);
  assert.equal(z.noten().length, 2, 'the kick stays (overdub)');
});

test('three notes in one pass are one write, a note of the next pass waits', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const vor = (await z.eintraege()).length;
  await z.an(8.5, 40); await z.an(9.5, 41); await z.an(10.5, 42);
  await z.an(11.95, 43);   // quantises to step 0 of pass 1
  z.uhr(11.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor + 1, 'one write');
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40, 41, 42]);
});

test('a note after the flush point goes with the next pass', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40);
  z.uhr(11.0); await z.ruhe();
  const vor = (await z.eintraege()).length;
  await z.an(11.3, 41);   // step 13 of pass 0
  z.uhr(11.9); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor, 'no second write in pass 0');
  await z.an(13.0, 42);   // step 4 of pass 1
  z.uhr(15.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor + 1, 'one write for pass 1');
  const n41 = z.noten().find((n) => n.ton === 41);
  assert.equal(n41.beat, 3.25);
  assert.ok(z.noten().find((n) => n.ton === 42));
});

test('beat is taken on arrival', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  let frei; const spaet = new Promise((ok) => { frei = ok; });
  z.kern.status = () => spaet;
  z.uhr(9.0);
  const p = z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 100 }, 'andreas');
  await warte(); z.uhr(9.6);   // the receipt comes 300 ms of test clock later
  frei({ status: 1, grund: '' });
  assert.equal((await p).j.aufgenommen, true);
  z.kern.status = () => ({ status: 1, grund: '' });
  z.uhr(11.0); await z.ruhe();
  assert.equal(neue(z)[0].beat, 1, 'step 4, not step 6');
});

test('silent unit records nothing', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  assert.equal((await z.bereich.aufnahme({ platz: 1, spur: 2, an: true }, 'andreas')).code, 200);
  const vor = (await z.eintraege()).length;
  const a = await z.an(9.0, 40, 2);
  assert.deepEqual([a.code, a.j.aufgenommen], [200, false]);
  z.uhr(30); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor);
});

// REPL replaces per pass only what the pass played (Andreas 2026-12-16): the range from its first to its last played step
test('replace removes only the played range of each pass', async (t) => {
  const z = await aufbau(t);
  await z.bereit('ersetzen');
  await z.an(9.0, 40);   // step 4 of pass 0: the kick at step 0 is outside the range
  z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40], 'the kick stays');
  await z.an(13.0, 41);   // step 4 of pass 1: replaces what pass 0 put there
  z.uhr(15.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 41], 'the played step is replaced, the rest stays');
  await z.an(16.0, 42);   // step 0 of pass 2: the kick is in the range now
  z.uhr(19.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [41, 42]);
});

test('replace: a pass that played nothing writes nothing and removes nothing', async (t) => {
  const z = await aufbau(t);
  await z.bereit('ersetzen');
  const vor = (await z.eintraege()).length;
  z.uhr(11.0); z.uhr(15.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
});

test('relaunch flushes into the old slot', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const vor2 = z.noten(1, 2).length;
  await z.an(9.0, 40);
  const vor = (await z.eintraege()).length;
  z.uhr(10.0); z.zelleEv(1, { zelle: 2, ab_beat: 12 }); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor + 1, 'one write');
  assert.equal(neue(z, 1).length, 1, 'into slot 1');
  assert.equal(z.noten(1, 2).length, vor2, 'none into slot 2');
  z.uhr(15.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor + 1, 'nothing left to write');
});

test('undo recorded pass removes the newest flush, then the one before, then refuses', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  await z.an(13.5, 41); z.uhr(15.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40, 41]);
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme.schritte, 2);
  const a = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  // slim answer: rev plus the one changed cell, no project
  assert.equal(a.j.projekt, undefined);
  assert.deepEqual(Object.keys(a.j).sort(), ['gruppe_id', 'ok', 'rev', 'zellen']);
  assert.equal(a.j.rev, z.projekt().rev);
  assert.deepEqual(a.j.zellen.map((c) => [c.spur, c.slot]), [[1, 1]]);
  assert.deepEqual(a.j.zellen[0].zelle.noten.map((n) => n.ton).sort(), [36, 40]);
  assert.equal((await z.eintraege()).at(-1).label, 'Machine A: undo recorded pass');
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
  const c = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.deepEqual([c.code, fehler(c), c.j.text], [409, 'argument_ungueltig', 'nothing recorded to undo']);
});

test('undo still works after the take ended; the levels go with the machine', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  await z.an(13.5, 41); z.uhr(15.0); await z.ruhe();
  const a = await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  assert.deepEqual([a.code, a.j.aufnahme], [200, null]);
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme, null, 'disarmed: no take in the stand');
  const u = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40]);
  // a note played now is not recorded (the take is over), and a re-arm continues with the remaining level
  assert.equal((await z.bereich.note({ platz: 1, spur: 1, ton: 50, vel: 100 }, 'andreas')).j.aufgenommen, false);
  assert.equal((await z.bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas')).code, 200);
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme.schritte, 1);
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
  const c = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.deepEqual([c.code, fehler(c), c.j.text], [409, 'argument_ungueltig', 'nothing recorded to undo']);
});

test('undo after the end is gone once the machine is cleared', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  assert.equal((await z.bereich.leeren({ platz: 1 }, 'andreas')).code, 200);
  const c = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.equal(c.code, 409);
});

test('undo of a replace flush puts the removed notes back', async (t) => {
  const z = await aufbau(t);
  await z.bereit('ersetzen');
  await z.an(8.0, 40); z.uhr(11.0); await z.ruhe();   // step 0: the kick is inside the played range
  assert.deepEqual(z.noten().map((n) => n.ton), [40]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
});

test('step edit and flush in one pass keep both', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40);
  const a = await z.bereich.noten({ platz: 1, spur: 1, slot: 1, dazu: [{ beat: 0.5, laenge: 0.125, ton: 50, vel: 100 }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40, 50]);
});

test('new core generation ends the take without a write', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.bereich.ereignis('/k/willkommen', { generation: 1 });
  await z.an(9.0, 40);
  const vor = (await z.eintraege()).length;
  z.bereich.ereignis('/k/willkommen', { generation: 2 });
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme, null);
  assert.equal(z.verteilt.filter((e) => 'aufnahme' in e.f).at(-1).f.aufnahme, null);
  z.uhr(11.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor);
});

test('stand and event carry the take; disarm flushes what is pending', async (t) => {
  const z = await aufbau(t);
  const n0 = z.verteilt.length;
  await z.bereit();
  const vorgabe = { modus: 'overdub', offen: 0, schritte: 0, quant: { raster: 'zelle', staerke: 100, swing: 'M', vel: 'roh' }, start: 'sofort', ab_beat: null,
    einzaehl: null, pass: 0, geister: [], klick: false };
  assert.deepEqual(z.bereich.stand().j[1].spuren[0].aufnahme, vorgabe);
  assert.equal(z.bereich.stand().j[1].spuren[1].aufnahme, null);
  const ev = z.verteilt.slice(n0).filter((e) => 'aufnahme' in e.f);
  assert.deepEqual(ev.at(-1), { a: 'maschine', f: { platz: 1, spur: 1, aufnahme: vorgabe, letzter_take: false } });
  assert.equal(z.bereich.stand().j[1].spuren[0].letzter_take, false, 'no pass written yet: nothing for QUANT LAST');
  await z.an(9.0, 40);
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme.offen, 1);
  const a = await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  assert.deepEqual([a.code, a.j.aufnahme], [200, null]);
  assert.equal(neue(z).length, 1, 'flushed on disarm');
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme, null);
  assert.equal(z.verteilt.filter((e) => 'aufnahme' in e.f).at(-1).f.aufnahme, null);
});

test('note plays through the core with the track nr and records nothing when not armed', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const a = await z.bereich.note({ platz: 1, spur: 2, ton: 48, vel: 100 }, 'andreas');
  assert.deepEqual([a.code, a.j.ok, a.j.aufgenommen], [200, true, false]);
  const s = z.gesendet('/k/arr/note');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0].felder, { spur: z.spuren()[1].nr, ton: 48, vel: 100 });
  assert.equal(fehler(await z.bereich.note({ platz: 1, spur: 3, ton: 48, vel: 100 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.note({ platz: 1, spur: 1, ton: 128, vel: 100 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.aufnahme({ platz: 1, spur: 1, an: 1 }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.aufnahme({ platz: 1, spur: 1, an: true, modus: 'x' }, 'andreas')), 'argument_ungueltig');
  assert.equal(fehler(await z.bereich.aufnahme({ platz: 1, spur: 1, an: true, extra: 1 }, 'andreas')), 'argument_unbekannt');
});

test('a cleared machine ends its takes', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40);
  const r = await z.bereich.leeren({ platz: 1 }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(z.verteilt.filter((e) => 'aufnahme' in e.f).at(-1).f.aufnahme, null);
});

test('without a clock the note is played but not recorded', async (t) => {
  const z = await aufbau(t);
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  z.zelleEv(1, { zelle: 1, ab_beat: 8 });   // no /uhr yet
  assert.equal((await z.bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas')).code, 200);
  const a = await z.bereich.note({ platz: 1, spur: 1, ton: 40, vel: 100 }, 'andreas');
  assert.deepEqual([a.code, a.j.aufgenommen, z.gesendet('/k/arr/note').length], [200, false, 1]);
});

// ---------- review fixes ----------
test('two flushes replacing the same step and two undos end in exactly the original cell', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(8.0, 41); z.uhr(11.0); await z.ruhe();   // replaces the kick (step 0) with 41
  await z.an(12.0, 40); z.uhr(15.0); await z.ruhe();   // replaces 41 with 40
  assert.deepEqual(z.noten().map((n) => n.ton), [40]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [41]);
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => [n.beat, n.ton]), [[0, 36]], 'the kick only, no duplicate');
});

test('a note at the launch seam goes into the waiting slot with its anchor', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const vor1 = z.noten(1, 1).length;
  z.uhr(11.5); z.zelleEv(1, { zelle: 1, ab_beat: 8, wartend: 2, wartend_ab: 12 });
  assert.equal((await z.an(12.5, 40)).j.aufgenommen, true);   // step 2 of slot 2
  const vor = (await z.eintraege()).length;
  z.uhr(12.6); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor, 'the waiting slot is not flushed early');
  z.zelleEv(1, { zelle: 2, ab_beat: 12 });
  z.uhr(15.0); await z.ruhe();
  assert.equal((await z.eintraege()).length, vor + 1);
  assert.deepEqual(z.noten(1, 2).filter((n) => n.ton === 40).map((n) => n.beat), [0.5]);
  assert.equal(z.noten(1, 1).length, vor1, 'slot 1 untouched');
});

test('a note at the seam of a pending stop is not recorded', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(11.5); z.zelleEv(1, { zelle: 1, ab_beat: 8, wartend: 0, wartend_ab: 12 });
  assert.equal((await z.an(12.5, 40)).j.aufgenommen, false);
});

function attrappe(antworten) {
  const zelle = { id: 'z1', laenge_beats: 4, noten: [] };
  const p = { spuren: [{ id: 's1', mzellen: [zelle] }] };
  const st = { beat: 8.5, quellen: [], befehle: [] };
  const h = {
    projekt: () => p, maschineDa: (q) => ({ spuren: q.spuren, m: { typ: 'rb338' } }),
    spiegel: () => ({ zelle: 1, ab_beat: 8, wartend: -1, wartend_ab: 0, verwaist: 0 }), pass: () => 4, beatJetzt: () => st.beat,
    verteile() {}, log: (o) => st.log = [...(st.log ?? []), o],
    async schreibe(platz, quelle, label, plane) { st.quellen.push(quelle); const b = plane(p); st.befehle.push(b); return antworten(st, b); },
  };
  return { st, a: new MaschinenAufnahme(h) };
}

test('a transient refusal keeps the notes for the next tick and logs; another refusal logs and drops', async (t) => {
  let n = 0;
  const ok = { code: 200, j: { projekt: { spuren: [{ id: 's1', mzellen: [{ noten: [{ id: 'n1' }] }] }] } } };
  const { st, a } = attrappe(() => (++n === 1 ? { code: 409, j: { fehler: 'beschaeftigt' } } : n === 2 ? ok : { code: 409, j: { fehler: 'kein_kern' } }));
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  st.beat = 9; a.note(1, 's1', 40, 100, 9);
  st.beat = 11; a.tick(); await a.ruhe();
  assert.equal(st.log.at(-1).ereignis, 'maschine_aufnahme_abgelehnt');
  assert.match(st.log.at(-1).text, /beschaeftigt/);
  assert.equal(a.stand('s1').offen, 1, 'kept');
  st.beat = 11.1; a.tick(); await a.ruhe();
  assert.equal(a.stand('s1').offen, 0);
  assert.equal(st.befehle.length, 2, 'written on the retry');
  st.beat = 13; a.note(1, 's1', 41, 100, 13);
  st.beat = 15; a.tick(); await a.ruhe();
  assert.equal(a.stand('s1').offen, 0, 'dropped');
  assert.equal(st.log.at(-1).ereignis, 'maschine_aufnahme_abgelehnt');
});

// The load lock of a freeze, export, bounce or PLAY+REC does not answer 409, it throws: the same transient refusal
test('a thrown beschaeftigt (load lock) keeps the notes of a running take until the next tick', async (t) => {
  const ok = { code: 200, j: { projekt: { spuren: [{ id: 's1', mzellen: [{ noten: [{ id: 'n1' }] }] }] } } };
  let gesperrt = true;
  const { a, st } = attrappe(() => { if (gesperrt) throw new ProjFehler(409, 'beschaeftigt'); return ok; });
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  st.beat = 9; a.note(1, 's1', 40, 100, 9);
  st.beat = 11; a.tick(); await a.ruhe();
  assert.equal(a.stand('s1').offen, 1, 'kept');
  gesperrt = false;
  st.beat = 11.1; a.tick(); await a.ruhe();
  assert.equal(a.stand('s1').offen, 0);
  assert.equal(st.befehle.length, 2, 'written once the lock is gone');
});

test('notes of an ended take wait out a lock of several seconds and are written after it', async (t) => {
  const ok = { code: 200, j: { projekt: { spuren: [{ id: 's1', mzellen: [{ noten: [{ id: 'n1' }] }] }] } } };
  const bis = Date.now() + 2500;
  let geschrieben = 0;
  const { a, st } = attrappe(() => { if (Date.now() < bis) throw new ProjFehler(409, 'beschaeftigt'); geschrieben++; return ok; });
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  st.beat = 9; a.note(1, 's1', 40, 100, 9);
  await a.arm(1, 1, 's1', false, 'overdub', 'andreas');   // disarm while the lock holds
  assert.ok(Date.now() < bis, 'the disarm does not wait for the lock');
  for (let i = 0; i < 100 && geschrieben === 0; i++) await warte(100);
  assert.equal(geschrieben, 1);
});

test('a machine cleared while ended notes wait for the lock writes nothing', async (t) => {
  let versuche = 0;
  const { a, st } = attrappe(() => { versuche++; throw new ProjFehler(409, 'beschaeftigt'); });
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  st.beat = 9; a.note(1, 's1', 40, 100, 9);
  await a.arm(1, 1, 's1', false, 'overdub', 'andreas');
  a.behalte(new Set());
  const vor = versuche;
  await warte(1400);
  assert.equal(versuche, vor);
});

// Notes of a slot that no longer plays are flushed at once, not per pass: under a lock that must not become one write and one log line per /uhr
test('a lock does not turn every tick into a write attempt and a log line', async () => {
  const ok = { code: 200, j: { projekt: { spuren: [{ id: 's1', mzellen: [{ noten: [{ id: 'n1' }] }] }] } } };
  let gesperrt = true, spielt = 1, versuche = 0;
  const zelle = { id: 'z1', laenge_beats: 4, noten: [] };
  const p = { spuren: [{ id: 's1', mzellen: [zelle, zelle] }] };
  const log = [];
  const a = new MaschinenAufnahme({ projekt: () => p, maschineDa: (q) => ({ spuren: q.spuren, m: { typ: 'rb338' } }),
    spiegel: () => ({ zelle: spielt, ab_beat: 8, wartend: -1, wartend_ab: 0, verwaist: 0 }), pass: () => 4, beatJetzt: () => 9, verteile() {}, log: (o) => log.push(o),
    async schreibe(platz, quelle, label, plane) { versuche++; plane(p); if (gesperrt) throw new ProjFehler(409, 'beschaeftigt'); return ok; } });
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  a.note(1, 's1', 40, 100, 9);
  spielt = 2;   // another pattern was launched while the lock holds
  for (let i = 0; i < 50; i++) { a.tick(); await a.ruhe(); }
  assert.ok(versuche <= 2, `${versuche} write attempts in 50 ticks`);
  assert.equal(log.length, 1, 'one line for one lock');
  gesperrt = false;
  await warte(1100);
  a.tick(); await a.ruhe();
  assert.equal(a.stand('s1').offen, 0, 'written once the lock is gone');
});

test('a machine cleared after a re-arm writes nothing of the ended take that still waits for the lock', async (t) => {
  let versuche = 0, gesperrt = true, geschrieben = 0;
  const { a, st } = attrappe(() => { versuche++; if (gesperrt) throw new ProjFehler(409, 'beschaeftigt'); geschrieben++; return { code: 200, j: {} }; });
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');
  st.beat = 9; a.note(1, 's1', 40, 100, 9);
  await a.arm(1, 1, 's1', false, 'overdub', 'andreas');   // the ended take waits for the lock
  await a.arm(1, 1, 's1', true, 'overdub', 'andreas');    // a new take replaces it in the take list
  a.behalte(new Set());
  gesperrt = false;
  await warte(1400);
  assert.equal(geschrieben, 0);
});

test('undo uses the source of the caller, not of the take', async (t) => {
  const { st, a } = attrappe(() => ({ code: 200, j: { projekt: { spuren: [{ id: 's1', mzellen: [{ noten: [{ id: 'n1' }] }] }] } } }));
  await a.arm(1, 1, 's1', true, 'overdub', 'cypher');
  a.note(1, 's1', 40, 100, 9); st.beat = 11; a.tick(); await a.ruhe();
  assert.equal(st.quellen.at(-1), 'cypher');
  await a.zurueck(1, 's1', 'andreas');
  assert.equal(st.quellen.at(-1), 'andreas');
});

// task 6: notes of a controller (/e/note) go into the take of the focused track
const taste = (z, ton, vel, beat) => z.bereich.ereignis('/e/note', { quelle: 1, ton, vel, beat });
async function einheit2(z, arm = true) {
  assert.equal((await z.bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
  assert.equal((await z.bereich.zelle({ platz: 1, spur: 2, slot: 1, zelle: Z() }, 'andreas')).code, 200);
  z.uhr(8.5); z.zelleEv(2, { zelle: 1, ab_beat: 8 });
  if (arm) assert.equal((await z.bereich.aufnahme({ platz: 1, spur: 2, an: true }, 'andreas')).code, 200);
}

test('controller note records into the focused armed unit', async (t) => {
  const z = await aufbau(t);
  await einheit2(z);
  z.fokus.id = z.spuren()[1].id;
  z.uhr(9.0); taste(z, 45, 120, 9.0);
  z.uhr(9.3); taste(z, 45, 0, 9.3);
  z.uhr(11.0); await z.ruhe();
  const n = z.noten(2, 1).filter((x) => x.ton === 45);
  assert.equal(n.length, 1);
  assert.deepEqual([n[0].beat, n[0].vel], [1, 127]);   // beat 9.0 on anchor 8 = step 4
  assert.equal(z.gesendet('/k/arr/note').length, 0, 'the core played the key already');
});

test('controller note without focus or arm is ignored', async (t) => {
  const z = await aufbau(t);
  await einheit2(z);
  const vorher = JSON.stringify(z.noten(2, 1));
  z.fokus.id = null;                      // no focus
  z.uhr(9.0); taste(z, 45, 120, 9.0); taste(z, 45, 0, 9.3);
  z.fokus.id = z.spuren()[0].id;          // focus on another track while the take of unit 2 is armed
  z.uhr(9.5); taste(z, 46, 120, 9.5); taste(z, 46, 0, 9.8);
  z.uhr(11.0); await z.ruhe();
  assert.equal(JSON.stringify(z.noten(2, 1)), vorher);
  assert.equal(z.bereich.aufn.stand(z.spuren()[1].id).offen, 0);
  assert.equal(z.gesendet('/k/arr/note').length, 0);
});

test('controller note on a focused unit that is not armed is ignored', async (t) => {
  const z = await aufbau(t);
  await einheit2(z, false);
  z.fokus.id = z.spuren()[1].id;
  const vorher = JSON.stringify(z.noten(2, 1));
  z.uhr(9.0); taste(z, 45, 120, 9.0); taste(z, 45, 0, 9.3);
  z.uhr(11.0); await z.ruhe();
  assert.equal(JSON.stringify(z.noten(2, 1)), vorher);
});

test('an off after a focus change closes the note in the take that holds it', async (t) => {
  const z = await aufbau(t);
  await einheit2(z);
  z.fokus.id = z.spuren()[1].id;
  z.uhr(8.5); taste(z, 45, 120, 8.5);
  z.fokus.id = z.spuren()[0].id;            // a touch moved the focus while the key is held
  z.uhr(8.8); taste(z, 45, 0, 8.8);
  assert.equal(z.bereich.aufn.stand(z.spuren()[1].id).offen, 1, 'recorded');
  z.uhr(11.0); await z.ruhe();
  const n = z.noten(2, 1).filter((x) => x.ton === 45);
  assert.equal(n.length, 1);
  assert.ok(n[0].laenge < 0.5, `closed at the off, not at the flush (length ${n[0].laenge})`);
});

// acceptance run 2026-12-04 (B6): REPL switched on during a running take showed REPL and replaced nothing, because replace cleared only at the first flush of a slot
const modusSetzen = (z, modus) => z.bereich.aufnahme({ platz: 1, spur: 1, an: true, modus }, 'andreas');

test('switching overdub -> replace during a take: the next flush replaces its played range', async (t) => {
  const z = await aufbau(t);
  await z.bereit('overdub');
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40], 'overdub keeps the kick');
  assert.equal((await modusSetzen(z, 'ersetzen')).code, 200);
  await z.an(13.0, 41); z.uhr(15.0); await z.ruhe();   // step 4 of pass 1: the 40 of pass 0 is in the range
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 41], 'the played step was replaced, the kick is outside');
  await z.an(17.5, 42); z.uhr(19.0); await z.ruhe();   // step 6 of pass 2: nothing there
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 41, 42]);
});

test('switching replace -> overdub during a take stops replacing', async (t) => {
  const z = await aufbau(t);
  await z.bereit('ersetzen');
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40]);
  assert.equal((await modusSetzen(z, 'overdub')).code, 200);
  await z.an(14.0, 41); z.uhr(15.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40, 41]);
  assert.equal((await modusSetzen(z, 'ersetzen')).code, 200);   // and back
  await z.an(17.0, 42); z.uhr(19.0); await z.ruhe();            // step 4 of pass 2: the 40 goes
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 41, 42]);
});

test('UNDO PASS goes pass by pass across a mode change', async (t) => {
  const z = await aufbau(t);
  await z.bereit('overdub');
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();                                   // pass 1 (overdub): [36, 40]
  await modusSetzen(z, 'ersetzen');
  await z.an(13.0, 41); z.uhr(15.0); await z.ruhe();                                  // pass 2 (replace over step 4): [36, 41]
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 41]);
  const zurueck = () => z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.equal((await zurueck()).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40], 'pass 2 undone: the replaced note is back');
  assert.equal((await zurueck()).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36], 'pass 1 undone');
  assert.equal((await zurueck()).code, 409, 'nothing more to undo');
});

// plan 2 acceptance 2026-12-03: after the take ended, aufnahme_zurueck undoes the last take, but never over newer hand work in that pattern
test('undo after the end is refused (aufnahme_ueberholt) once a hand edit changed the recorded pattern', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  const h = await z.bereich.noten({ platz: 1, spur: 1, slot: 1, dazu: [{ beat: 2, laenge: 0.25, ton: 60, vel: 90 }] }, 'andreas');
  assert.equal(h.code, 200, JSON.stringify(h.j));
  const vorher = z.noten().map((n) => n.ton).sort();
  assert.deepEqual(vorher, [36, 40, 60]);
  const c = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
  assert.deepEqual([c.code, fehler(c)], [409, 'aufnahme_ueberholt']);
  assert.match(c.j.text, /edited/);
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), vorher, 'the hand work is untouched');
});

test('undo after the end still works after an edit of ANOTHER slot of that machine', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  const h = await z.bereich.noten({ platz: 1, spur: 1, slot: 2, dazu: [{ beat: 2, laenge: 0.25, ton: 60, vel: 90 }] }, 'andreas');
  assert.equal(h.code, 200, JSON.stringify(h.j));
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 200);
  assert.deepEqual(z.noten().map((n) => n.ton), [36]);
});

// the stand tells whether a newest take exists (QUANT LAST and UNDO PASS of the play-in bar are enabled by it, also after the take ended)
test('letzter_take: false without a pass, true once a pass is written and after the take ended, false after the undo and after a hand edit dropped the levels', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  const stand = () => z.bereich.stand().j[1].spuren[0].letzter_take;
  const ereignis = () => z.verteilt.filter((e) => 'letzter_take' in e.f).at(-1).f;
  assert.equal(stand(), false, 'armed, nothing written yet');
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();
  assert.equal(stand(), true, 'a pass is written');
  assert.deepEqual([ereignis().spur, ereignis().letzter_take], [1, true]);
  await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
  assert.equal(z.bereich.stand().j[1].spuren[0].aufnahme, null);
  assert.equal(stand(), true, 'the take ended, its levels stay');
  assert.deepEqual([ereignis().aufnahme, ereignis().letzter_take], [null, true], 'the event says so: the bar gets it without reloading the stand');
  const h = await z.bereich.noten({ platz: 1, spur: 1, slot: 1, dazu: [{ beat: 2, laenge: 0.25, ton: 60, vel: 90 }] }, 'andreas');
  assert.equal(h.code, 200, JSON.stringify(h.j));
  assert.equal(stand(), false, 'a hand edit of the recorded pattern drops the levels');
  assert.equal(ereignis().letzter_take, false, 'and the bar hears of it');
});

// Track ids (s1, s2, ...) and note ids are per project: a take must not reach into the project opened after its own
test('a project switch ends the takes: no write and no undo level reaches the next project', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  await z.an(9.0, 40); z.uhr(11.0); await z.ruhe();   // one written pass: an undo level
  await z.an(13.0, 41);                               // waits for its flush, the take is still armed
  const { slug } = new Projekte(path.join(z.tmp, 'projekte')).lege('Other', {});
  assert.equal((await z.s.oeffnen(slug, 'andreas', true)).code, 200);
  assert.equal((await z.s.liveOeffnen('andreas', true)).code, 200);
  const spur = z.bereich.stand().j[1].spuren[0];
  assert.deepEqual([spur.aufnahme, spur.letzter_take], [null, false]);
  const vor = z.noten().map((n) => n.ton).sort();
  assert.equal((await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas')).code, 409);
  z.zelleEv(1, { zelle: 1, ab_beat: 8 }); z.uhr(15.0); await z.ruhe();
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), vor);
});

// a project undo already brought back what a REPL pass had removed: taking the pass back afterwards must not store those notes twice
const inhalte = (noten) => noten.map(({ id: _id, ...n }) => JSON.stringify(n)).sort();
for (const [name, ende] of [['while REC is on', false], ['after REC was stopped', true]]) {
  test(`project undo of a REPL pass, then UNDO PASS ${name}: no hit is in the pattern twice`, async (t) => {
    const z = await aufbau(t);
    await z.bereit('ersetzen');
    const vorher = inhalte(z.noten());
    await z.an(8.0, 40); z.uhr(11.0); await z.ruhe();   // step 0: the kick is replaced
    if (ende) await z.bereich.aufnahme({ platz: 1, spur: 1, an: false }, 'andreas');
    await z.undo();
    assert.deepEqual(inhalte(z.noten()), vorher);
    const a = await z.bereich.aufnahmeZurueck({ platz: 1, spur: 1 }, 'andreas');
    if (ende) assert.deepEqual([a.code, fehler(a)], [409, 'aufnahme_ueberholt']);
    else assert.equal(a.code, 200, JSON.stringify(a.j));
    assert.deepEqual(inhalte(z.noten()), vorher);
  });
}

test('project undo of a REPL pass, then QUANT LAST: the replaced notes are not stored twice', async (t) => {
  const z = await aufbau(t);
  await z.bereit('ersetzen');
  assert.equal((await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: '1/4' }, 'andreas')).code, 200);
  await z.an(8.4, 40); z.uhr(11.0); await z.ruhe();   // on the quarter: step 0, the kick is replaced
  await z.undo();
  assert.equal((await z.bereich.aufnahmeQuant({ platz: 1, spur: 1, raster: 'zelle' }, 'andreas')).code, 200);
  const a = await z.bereich.aufnahmeNachquant({ platz: 1, spur: 1 }, 'andreas');   // on the 16th: step 2, beside the kick
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.noten().map((n) => n.ton).sort(), [36, 40], 'the kick once, the take once');
});
