// Wave 27 P3: the read-only versions diff. Two small stored projects through the real session: what the answer names, the "jetzt" side, refusals,
// the 4 KB cut with counts, and that nothing is written or reloaded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefKontext, sitzung } from './support/proj_context.mjs';
import { vergleicheVersionen, VERGLEICH_BYTES } from '../project/versionen_comparison.ts';

const noten = (...toene) => toene.map((ton, i) => ({ beat: i, laenge: 0.5, ton, vel: 100 }));
const clip = (spur, start, ...toene) => ({ befehl: 'clip_neu', spur_id: spur, art: 'midi', start_beat: start, laenge_beats: 4, noten: noten(...toene) });

const rev = (s) => s.aktuell('voll').j.projekt.rev;

// project A: two tracks (Kick with one clip, Bass); saved as version "a"
async function aufbau(t) {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('V', 'andreas');
  const g = async (befehle, label = 'x') => {
    const r = await s.aendern({ rev: rev(s), label, befehle }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
    return r;
  };
  await g([{ befehl: 'spur_neu', art: 'instrument', name: 'Kick' }, { befehl: 'spur_neu', art: 'instrument', name: 'Bass' }]);
  await g([clip('s1', 0, 36, 36)]);
  const a = await s.versionSichern('a', 'andreas');
  return { s, k, g, a: a.id };
}

test('two stored states: tracks added, removed, renamed, per-track changes with old and new, tempo, markers, line of the three biggest', async (t) => {
  const { s, g, a } = await aufbau(t);
  await g([{ befehl: 'tempo_setzen', bpm: 132 }, { befehl: 'spur_aendern', spur_id: 's1', name: 'Kick 2', fader_db: -3, mute: true },
    { befehl: 'spur_loeschen', spur_id: 's2' }, { befehl: 'spur_neu', art: 'instrument', name: 'Pad' },
    { befehl: 'marker_setzen', beat: 8, name: 'Drop' }]);
  await g([{ befehl: 'clip_aendern', clip_id: 'c1', start_beat: 4 }, { befehl: 'noten_neu', clip_id: 'c1', noten: [{ beat: 2, laenge: 0.5, ton: 38, vel: 90 }] }]);
  const b = (await s.versionSichern('b', 'andreas')).id;
  const v = s.versionVergleich(a, b);
  assert.deepEqual([v.von, v.nach, v.gleich], [a, b, false]);
  assert.deepEqual(v.tempo_bpm, { alt: 120, neu: 132 });
  assert.deepEqual(v.spuren.neu.map((x) => x.name), ['Pad']);
  assert.deepEqual(v.spuren.weg.map((x) => x.name), ['Bass']);
  assert.deepEqual(v.spuren.umbenannt, [{ id: 's1', alt: 'Kick', neu: 'Kick 2' }]);
  const kick = v.geaendert.find((x) => x.id === 's1');
  assert.deepEqual([kick.fader_db, kick.mute], [{ alt: 0, neu: -3 }, { alt: false, neu: true }]);
  assert.deepEqual(kick.clips.verschoben, [{ id: 'c1', von_beat: 0, nach_beat: 4 }]);
  assert.deepEqual(kick.clips.geaendert, [{ id: 'c1', noten: { alt: 2, neu: 3 } }]);
  assert.deepEqual(v.marker, { neu: ['Drop'] });
  assert.equal(v.zeile.split('; ').length, 3, v.zeile);
  assert.match(v.zeile, /tempo 120 to 132 BPM/);
  assert.ok(JSON.stringify(v).length <= VERGLEICH_BYTES);
});

test('"jetzt" is the open state, in either position; the same state twice is gleich', async (t) => {
  const { s, g, a } = await aufbau(t);
  assert.deepEqual(s.versionVergleich(a, 'jetzt').gleich, true);
  assert.deepEqual(s.versionVergleich('jetzt', 'jetzt').zeile, 'no difference');
  await g([{ befehl: 'taktart_setzen', taktart: [3, 4] }]);
  const vor = s.versionVergleich(a, 'jetzt'), zurueck = s.versionVergleich('jetzt', a);
  assert.deepEqual(vor.taktart, { alt: '4/4', neu: '3/4' });
  assert.deepEqual(zurueck.taktart, { alt: '3/4', neu: '4/4' });
});

test('inserts, sends, returns and automation lanes are named in project terms', async (t) => {
  const { s, g, a } = await aufbau(t);
  await g([{ befehl: 'return_neu', name: 'Hall' }]);
  await g([{ befehl: 'send_setzen', strang_id: 's1', return_id: 'r1', db: -12 }, { befehl: 'insert_setzen', strang_id: 's1', art: 'eq', pos: 0 },
    { befehl: 'auto_neu', strang_id: 's1', ziel: 'fader', punkte: [{ beat: 0, wert: 0.2 }, { beat: 2, wert: 0.6 }] }]);
  const v = s.versionVergleich(a, 'jetzt');
  const kick = v.geaendert.find((x) => x.id === 's1');
  assert.deepEqual(kick.sends, { alt: {}, neu: { r1: -12 } });
  assert.deepEqual(kick.automation, { neu: ['fader'] });
  assert.equal(kick.inserts.alt.length, 0); assert.ok(kick.inserts.neu.length >= 1);
  assert.ok(v.geaendert.some((x) => x.art === 'return' && x.neu === true && x.name === 'Hall'), JSON.stringify(v.geaendert));
});

test('refused: unknown version (version_unbekannt), no project (kein_projekt); nothing is written, the core gets no reload', async (t) => {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  assert.throws(() => s.versionVergleich('a', 'b'), (e) => e.grund === 'kein_projekt' || e.fehler === 'kein_projekt' || /kein_projekt/.test(String(e.message)));
  await s.neu('V', 'andreas');
  const rev0 = rev(s);
  const gesendet = k.log?.length;
  assert.throws(() => s.versionVergleich('jetzt', '20200101T000000000Z'), (e) => /version_unbekannt/.test(`${e.fehler}${e.grund}${e.message}`));
  assert.equal(rev(s), rev0);
  assert.equal(k.log?.length, gesendet);
});

test('a long list is cut with a count, the answer stays under 4 KB', () => {
  const basis = { rev: 0, wiedergabe_rev: 0, tempo_bpm: 120, taktart: [4, 4], spuren: [], marker: [] };
  const spur = (i) => ({ id: `s${i}`, name: `Track number ${i}`, art: 'instrument', fader_db: 0, pan: 0, mute: false, clips: [], sends: [], inserts: [] });
  const neu = { ...basis, spuren: Array.from({ length: 60 }, (_, i) => spur(i + 1)) };
  const v = vergleicheVersionen(basis, neu);
  assert.ok(JSON.stringify(v).length <= VERGLEICH_BYTES, String(JSON.stringify(v).length));
  assert.ok(v.spuren.neu.length < 60);
  assert.equal(v.spuren.neu.length + v.mehr['spuren.neu'], 60);
});
