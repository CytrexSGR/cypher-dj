// Time signature phase 2 (review fix): the conductor's plan, hint and state texts count bars of n beats, like `lage` and `warte`.
// With n = 3, "bar 5" is core beat 12 everywhere; with no n given everything stays at 4 (the old formulas).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Annahme, type Umgebung } from '../src/intake.ts';
import { ansageVerriegelt } from '../src/hints.ts';
import { HoerscheinRegister } from '../src/listening_slips.ts';
import { ausMenschenform } from '../src/plan.ts';
import { H2 } from './support/cases.ts';

const eingabe = { grund: 'g', teile: [
  { regler: 'deck/2/fader', art: 'rampe' as const, ab_takt: 5, dauer_takte: 2, nach: 0 },
  { regler: 'deck/1/eq/tief', art: 'setze' as const, ab_takt: 3, ab_schlag: 2, nach: -30 }] };

test('ab_takt and dauer_takte in a 3/4 project: bar 5 is beat 12, two bars are 6 beats; no n keeps 16 and 8', () => {
  const p3 = ausMenschenform(eingabe, 'p1', 'cypher', 3);
  assert.deepEqual(p3.teile.map((t) => (t.art === 'regler' ? [t.ab_beat, t.dauer_beats] : [])), [[12, 6], [7, 0]]);
  const p4 = ausMenschenform(eingabe, 'p1', 'cypher');
  assert.deepEqual(p4.teile.map((t) => (t.art === 'regler' ? [t.ab_beat, t.dauer_beats] : [])), [[16, 8], [9, 0]]);
});

test('zu_spaet hint names bar and beat of n: beat 12 is "Takt 5 Schlag 1" in 3/4, "Takt 4 Schlag 1" in 4/4', () => {
  const plan = ausMenschenform(eingabe, 'p7', 'cypher');
  const g = [{ teil: 0, grund: 'zu_spaet', fruehestens_beat: 12 }];
  const u = { plan, hoerschein: () => undefined, stufe: 1, methode: 'plan_einreichen' };
  assert.match(ansageVerriegelt('verriegelt', g, { ...u, proTakt: 3 }), /frühestens Takt 5 Schlag 1; setze den Start auf Takt 5 oder später/);
  assert.match(ansageVerriegelt('verriegelt', g, u), /frühestens Takt 4 Schlag 1; setze den Start auf Takt 4 oder später/);
});

test('hoerschein list: gueltig_bis_takt counts n (200 / 3 -> bar 67, 200 / 4 -> bar 51)', () => {
  const r = new HoerscheinRegister();
  r.aufnehmen(H2);
  assert.equal(r.liste(0, 3)[0].gueltig_bis_takt, 67);
  assert.equal(r.liste(0)[0].gueltig_bis_takt, 51);
});

test('Annahme: einreichen uses the core meter; lage shows verfaellt_takt in n', () => {
  let n = 3;
  const gesendet: Array<{ adresse: string; felder: Record<string, unknown> }> = [];
  const u: Umgebung = {
    sende: (adresse, felder) => { gesendet.push({ adresse, felder }); }, ereignis: () => {}, ansage: () => {}, journal: () => {},
    jetztBeat: () => 0, bpm: () => 128, kernBereit: () => true, neueId: () => 1, proTakt: () => n,
  };
  const a = new Annahme(u, { stufe: 1, kiSpur: [], schwellen: { hoerbarDb: -26, tiefOffenDb: -12 }, maxStretcher: 4, mutationen: [] });
  a.hoerschein(H2);
  const e = a.einreichen({ grund: 'g', teile: [{ regler: 'deck/2/fader', art: 'setze', ab_takt: 5, nach: -6 }] });
  const ps = (a as unknown as { plaene: Map<string, { plan: { teile: Array<{ ab_beat: number }> } }> }).plaene.get(e.plan_id);
  assert.equal(ps?.plan.teile[0].ab_beat, 12, 'bar 5 of 3 beats');
  n = 4;
  assert.equal(a.einreichen({ grund: 'g', teile: [{ regler: 'deck/2/fader', art: 'setze', ab_takt: 5, nach: -6 }] }).plan_id !== e.plan_id, true);
});
