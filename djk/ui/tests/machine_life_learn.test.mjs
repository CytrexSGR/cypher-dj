// LIFE on a controller: what the learn layer calls the targets, which kind they are and where a press goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zielArt, lifeName, LIFE_PATHS } from '../areas/learn/targets.ts';
import { faktorZiel } from '../areas/learn/faktor.ts';
import { LIFE_TARGET } from '../project/machine_life.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { pultPlaceIds, pultMachinePlaces } from '../../contract/pult.ts';

test('the amount is a knob, keep, keep_next and again are keys, one set per machine place', () => {
  assert.equal(LIFE_PATHS.length, pultMachinePlaces * 4);
  for (const p of LIFE_PATHS) {
    assert.ok(LIFE_TARGET.test(p), p);
    assert.equal(zielArt(p), p.endsWith('/amount') ? 'regler' : 'aktion', p);
    assert.ok(lifeName(p)?.endsWith(`machine ${p.split('/')[1]}`), p);
    assert.equal(faktorZiel(p), false, p);
  }
  assert.equal(zielArt(`modul/${pultPlaceIds[0]}/life/other`), null);
  assert.equal(lifeName('modul/A/blend'), null);
});

test('a learned key reaches LIFE, the release of AGAIN too; no other module target takes it', () => {
  const seen = [];
  const area = { greife: (target, value) => { seen.push([target, value]); return true; } };
  const w = new LernzielWeiterleitung({ deck: () => null, log: () => {}, life: () => area });
  const press = (target, value) => w.ereignis('/e/seitenziel', { ziel: target, wert: value, quelle: 1, sample: 0, beat: 0 });
  press('modul/A/life/amount', 64);
  press('modul/A/life/again', 1);
  press('modul/A/life/again', 0);
  press('modul/B/life/keep', 1);
  assert.deepEqual(seen, [['modul/A/life/amount', 64], ['modul/A/life/again', 1], ['modul/A/life/again', 0], ['modul/B/life/keep', 1]]);
});

test('a KEEP that turns out to write nothing counts as refused, not as carried out', () => {
  let refused = null;
  const area = { greife: (_target, _value, no) => { refused = no; return true; } };
  const w = new LernzielWeiterleitung({ deck: () => null, log: () => {}, life: () => area });
  w.ereignis('/e/seitenziel', { ziel: 'modul/A/life/keep', wert: 1, quelle: 1, sample: 0, beat: 0 });
  refused?.();
  assert.deepEqual(w.zaehler(), { ausgefuehrt: 0, abgelehnt: 1, ohne_wirkung: 0 });
});
