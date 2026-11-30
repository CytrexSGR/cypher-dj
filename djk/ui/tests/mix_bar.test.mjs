// FIND MIX task T2: the row scheduler of the compare clock (TaktZugang.zeilen, teile as its wrapper) and the one-round hook of KlangRunde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baueTaktZugang, TaktUhr } from '../areas/proj/sound_bar.ts';
import { KlangRunde } from '../areas/proj/sound_runde.ts';

function aufbau() {
  const gesendet = [];
  let n = 0;
  const ctx = { sende: (adresse, f) => { gesendet.push({ adresse, f }); return ++n; }, warteQuittung: async () => ({ status: 3 }) };
  const uhr = new TaktUhr();
  const projekt = { taktart: [4, 4], loop: { an: true, von_beat: 0, bis_beat: 8 },
    spuren: [{ id: 's1', nr: 2, name: 'Bass', geraet: { art: 'intern', name: 'bk', graph: 'g', parameter: {} } }] };
  const z = baueTaktZugang(ctx, uhr, () => ({ projekt }));
  return { z, gesendet };
}

test('zeilen sends one /k/teil per row with ab_beat, dauer_beats 0, politik 1 and the plan name', async () => {
  const { z, gesendet } = aufbau();
  const r = await z.zeilen('mix', 'cypher', 16, [{ pfad: 'spur/1/ins/1/an', wert: 1 }, { pfad: 'pm/fader', wert: -2.5 }]);
  assert.deepEqual(r, { ausgefuehrt: true });
  assert.equal(gesendet.length, 2);
  assert.ok(gesendet.every((g) => g.adresse === '/k/teil'));
  assert.deepEqual(gesendet.map((g) => [g.f.pfad, g.f.nach, g.f.ab_beat, g.f.dauer_beats, g.f.politik, g.f.plan, g.f.quelle]),
    [['spur/1/ins/1/an', 1, 16, 0, 1, 'mix', 'cypher'], ['pm/fader', -2.5, 16, 0, 1, 'mix', 'cypher']]);
});

test('an empty row list resolves ausgefuehrt without sending', async () => {
  const { z, gesendet } = aufbau();
  assert.deepEqual(await z.zeilen('mix', 'andreas', 8, []), { ausgefuehrt: true });
  assert.equal(gesendet.length, 0);
});

test('a row that is not executed gives ausgefuehrt false', async () => {
  const gesendet = [];
  const ctx = { sende: (a, f) => { gesendet.push(f); return 1; }, warteQuittung: async () => ({ status: 4 }) };
  const z = baueTaktZugang(ctx, new TaktUhr(), () => null);
  assert.deepEqual(await z.zeilen('mix', 'andreas', 8, [{ pfad: 'pm/fader', wert: 0 }]), { ausgefuehrt: false });
});

test('teile still sends spur/<slot>/bk/<k> and the fader row', async () => {
  const { z, gesendet } = aufbau();
  const r = await z.teile('klang', 'cypher', 12, 's1', { k3: 0.5 }, -1);
  assert.deepEqual(r, { ausgefuehrt: true });
  assert.deepEqual(gesendet.map((g) => [g.f.pfad, g.f.nach, g.f.ab_beat, g.f.dauer_beats, g.f.politik, g.f.plan]),
    [['spur/1/bk/3', 0.5, 12, 0, 1, 'klang'], ['spur/2/fader', -1, 12, 0, 1, 'klang']]);
  assert.deepEqual(await z.teile('klang', 'cypher', 12, 'unbekannt', { k1: 1 }), { ausgefuehrt: false });
});

test('KlangRunde.starte calls andereEnde once', () => {
  let n = 0;
  const projekt = { rev: 1, loop: { an: true, von_beat: 0, bis_beat: 8 }, spuren: [{ id: 's1', nr: 1, name: 'Bass', clips: [], geraet: { art: 'intern', name: 'bk', graph: 'g', parameter: {} } }] };
  const r = new KlangRunde({ ausgabe: { rendereKlangVarianten: async () => { throw new Error('stop'); } }, zugang: { offen: () => ({ slug: 'p', projekt }) },
    tabelle: () => [], andereEnde: async () => { n++; }, warte: async () => {}, setzeTimer: () => ({}), loescheTimer: () => {} });
  try { r.starte({ spur_id: 's1' }); } catch { /* the round may refuse; the hook ran before */ }
  assert.equal(n, 1);
});
