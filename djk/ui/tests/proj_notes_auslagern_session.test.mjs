// noten_auslagern and the `wahl` edits through the project session (areas/proj): the answer reports the new clip (`clips`, also in the short answer for the
// tools), one history entry per call, undo, and the refusals every command inherits (rev_veraltet, ki_gestoppt, spur_unbekannt).
import test from 'node:test';
import assert from 'node:assert/strict';
import { sitzung } from './support/proj_context.mjs';
import { kurzeAntwort } from '../areas/proj/area.ts';
import { grundCode } from '../areas/proj/mapping.ts';

const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };
const N = (beat, ton, vel = 100) => ({ beat, laenge: 0.5, ton, vel });
const GERAET = { art: 'intern', name: 'rb338', parameter: {} };
async function aufbau(t) {
  const z = sitzung(t);
  await z.s.neu('N', 'andreas');
  const r = await z.s.aendern({ rev: 0, label: 'Setup', befehle: [
    { befehl: 'spur_neu', art: 'instrument', name: 'A', geraet: GERAET }, { befehl: 'spur_neu', art: 'instrument', name: 'B', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 4, noten: [N(0, 36), N(1, 60), N(2, 62), N(3, 38)] }] }, 'cypher');
  return { ...z, rev: r.j.rev };
}
const clip = (z, id) => z.s.aktuell().j.projekt.spuren.flatMap((s) => s.clips).find((c) => c.id === id);

test('extraction through the session: the answer names the new clip, one history entry, undo gives it all back', async (t) => {
  const z = await aufbau(t);
  const r = await z.s.aendern({ rev: z.rev, label: 'Voice to its own track', befehle: [{ befehl: 'noten_auslagern', clip_id: 'c1', spur_id: 's2', wahl: { ton_von: 60 } }] }, 'cypher');
  assert.equal(r.code, 200, JSON.stringify(r.j).slice(0, 300));
  assert.deepEqual(r.j.clips, [{ befehl: 'noten_auslagern', von_clip_id: 'c1', clip_id: 'c2', spur_id: 's2', noten_zahl: 2, kopiert: false, quelle_noten_zahl: 2 }]);
  const kurz = kurzeAntwort(r);
  assert.equal(kurz.j.projekt, undefined);
  assert.deepEqual(kurz.j.clips, r.j.clips, 'the short answer of the tools carries the report too');
  assert.deepEqual(kurz.j.noten_zahl, { c1: 2, c2: 2 });
  assert.deepEqual(clip(z, 'c2').noten.map((n) => n.id), ['n2', 'n3']);
  assert.equal(z.s.verlaufListe().j.filter((e) => e.label === 'Voice to its own track').length, 1);
  const u = await z.s.umkehr('undo', { rev: r.j.rev }, 'cypher');
  assert.equal(u.code, 200);
  assert.equal(clip(z, 'c2'), undefined, 'the new clip is gone');
  assert.equal(clip(z, 'c1').noten.length, 4, 'the source has its notes again');
});

test('a list without extraction has no `clips` field; a selection edit answers like any note edit', async (t) => {
  const z = await aufbau(t);
  const r = await z.s.aendern({ rev: z.rev, label: 'Up an octave', befehle: [{ befehl: 'noten_aendern', clip_id: 'c1', wahl: { ton_von: 60 }, verschiebe: { ton: 12 } }] }, 'cypher');
  assert.equal(r.code, 200);
  assert.equal(r.j.clips, undefined);
  assert.deepEqual(clip(z, 'c1').noten.map((n) => n.ton), [36, 72, 74, 38]);
});

test('inherited refusals: rev_veraltet, spur_unbekannt, keine_noten_gewaehlt, ki_gestoppt (nothing changes)', async (t) => {
  const z = await aufbau(t);
  const befehl = { befehl: 'noten_auslagern', clip_id: 'c1', spur_id: 's2', wahl: { ton_von: 60 } };
  const alt = await fehlerVon(z.s.aendern({ rev: z.rev - 1, label: 'x', befehle: [befehl] }, 'cypher'));
  assert.deepEqual([alt.code, alt.fehler], [409, 'rev_veraltet']);
  const sp = await fehlerVon(z.s.aendern({ rev: z.rev, label: 'x', befehle: [{ ...befehl, spur_id: 's9' }] }, 'cypher'));
  assert.deepEqual([grundCode(sp.grund), sp.grund], [404, 'spur_unbekannt'], 'a command refusal carries its reason; the route maps it to the code');
  const leer = await fehlerVon(z.s.aendern({ rev: z.rev, label: 'x', befehle: [{ ...befehl, wahl: { ton_von: 100 } }] }, 'cypher'));
  assert.deepEqual([grundCode(leer.grund), leer.grund], [400, 'keine_noten_gewaehlt']);
  z.k.ki = true;
  const ki = await fehlerVon(z.s.aendern({ rev: z.rev, label: 'x', befehle: [befehl] }, 'cypher'));
  assert.deepEqual([ki.code, ki.fehler], [409, 'ki_gestoppt']);
  assert.equal(clip(z, 'c2'), undefined);
  assert.equal(clip(z, 'c1').noten.length, 4);
});
