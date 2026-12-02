// FIND MIX slice 2 (T8): the pure parts of the strip measure (project/mix_measurement.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { einStreifen, gleichWie, hinweiseVon, hoerbar, platzWort, streifenPaar } from '../project/mix_measurement.ts';
import { MIX_PEGEL_HOERBAR_DB } from '../project/mix_runde_contract.ts';

const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
function basis() {
  return lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'One' }, { befehl: 'spur_neu', art: 'audio', name: 'Two' },
    { befehl: 'master_aendern', fader_db: 0 }, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'eq' }]);
}

test('einStreifen: a track EQ move and a track fader are one strip', () => {
  const a = basis();
  assert.deepEqual(einStreifen(a, lauf(a, [{ befehl: 'insert_param_setzen', insert_id: 'i1', param: 'b3/gain', wert: -3 }])), { art: 'spur', id: 's1' });
  assert.deepEqual(einStreifen(a, lauf(a, [{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -4 }])), { art: 'spur', id: 's2' });
});

test('einStreifen: a group comp, a return send and a return stage', () => {
  const a = lauf(basis(), [{ befehl: 'gruppenspur_neu', name: 'Drums', mitglieder: ['s1'] }, { befehl: 'return_neu', name: 'Verb' }]);
  const g = a.gruppen[0], r = a.returns[0];
  assert.deepEqual(einStreifen(a, lauf(a, [{ befehl: 'insert_setzen', strang_id: g.id, pos: 0, art: 'komp' }])), { art: 'gruppe', id: g.id });
  assert.deepEqual(einStreifen(a, lauf(a, [{ befehl: 'insert_setzen', strang_id: r.id, pos: 0, art: 'eq' }])), { art: 'return', id: r.id });
  assert.deepEqual(einStreifen(a, lauf(a, [{ befehl: 'send_setzen', strang_id: 's1', return_id: r.id, db: -6 }])), { art: 'spur', id: 's1' });
});

test('einStreifen: a master stage, no change and two strips give null', () => {
  const a = basis();
  assert.equal(einStreifen(a, lauf(a, [{ befehl: 'master_aendern', fader_db: -2 }])), null);
  assert.equal(einStreifen(a, a), null);
  assert.equal(einStreifen(a, lauf(a, [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -4 }, { befehl: 'spur_aendern', spur_id: 's2', fader_db: -4 }])), null);
  assert.equal(einStreifen(a, lauf(a, [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -4 }, { befehl: 'master_aendern', fader_db: -2 }])), null);
});

test('streifenPaar: one touched strip is its own pair, an instrument variant pairs the track with its variant strip', () => {
  const a = basis();
  assert.deepEqual(streifenPaar(a, lauf(a, [{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -4 }]), []), { alt: { art: 'spur', id: 's2' }, neu: { art: 'spur', id: 's2' } });
  assert.equal(streifenPaar(a, a, []), null);
  const x = lauf(a, [{ befehl: 'spur_aendern', spur_id: 's1', mute: true }, { befehl: 'spur_neu', art: 'audio', name: 'V' }, { befehl: 'spur_aendern', spur_id: 's3', mute: false }]);
  const v = [{ von: 's1', nach: 's3' }];
  assert.deepEqual(streifenPaar(a, x, v), { alt: { art: 'spur', id: 's1' }, neu: { art: 'spur', id: 's3' } });
  assert.equal(streifenPaar(a, x, []), null, 'without a declared variant two touched strips are no pair');
  const y = lauf(x, [{ befehl: 'spur_aendern', spur_id: 's2', fader_db: -4 }]);
  assert.equal(streifenPaar(a, y, v), null, 'a third touched strip: no strip measure');
  const z = lauf(x, [{ befehl: 'master_aendern', fader_db: -2 }]);
  assert.equal(streifenPaar(a, z, v), null, 'the master changed too');
});

const M = (n) => ({ m: { n }, bild: [] });
test('gleichWie: the earliest earlier place that is not told apart', () => {
  const ms = [M(0), M(1), M(2), M(3)];
  const d = { '1-2': 0.8, '1-3': 1.3, '2-3': 0.5 };
  const u = (x, y) => d[`${x.m.n}-${y.m.n}`];
  assert.deepEqual(gleichWie(ms, u), [undefined, undefined, 'B', 'C']);
  assert.deepEqual(gleichWie([M(0), M(1), M(2), M(3)], (x, y) => (y.m.n === 3 && x.m.n === 1 ? 1.19 : 5)), [undefined, undefined, undefined, 'B']);
  assert.deepEqual(gleichWie([M(0), M(1), null], u), [undefined, undefined, undefined]);
});

test('hinweiseVon: true peak above -1 dBTP, a low band below 0', () => {
  assert.deepEqual(hinweiseVon({ true_peak_db: -1.0, korrelation_tief: 0 }), []);
  assert.deepEqual(hinweiseVon({ true_peak_db: -0.9, korrelation_tief: 0 }), ['true_peak']);
  assert.deepEqual(hinweiseVon({ true_peak_db: -3, korrelation_tief: -0.01 }), ['mono_tief']);
  assert.deepEqual(hinweiseVon({ true_peak_db: null, korrelation_tief: null }), []);
});

test('hoerbar: the strip measure and the level lift a place the master measure underrates', () => {
  assert.equal(MIX_PEGEL_HOERBAR_DB, 1.5);
  assert.equal(hoerbar({ staerke: 1.2, pegel_db: 0 }, undefined), true);
  assert.equal(hoerbar({ staerke: 0.33, pegel_db: 0.1 }, undefined), false);
  assert.equal(hoerbar({ staerke: 0.33, pegel_db: 0.1 }, { staerke: 1.2, pegel_db: 0 }), true, 'strip staerke');
  assert.equal(hoerbar({ staerke: 0.52, pegel_db: 0.4 }, { staerke: 0.9, pegel_db: -4 }), true, 'strip level 4 dB down');
  assert.equal(hoerbar({ staerke: 0.5, pegel_db: 0 }, { staerke: 0.9, pegel_db: -1.4 }), false);
  assert.equal(hoerbar({ staerke: 0.5, pegel_db: -1.5 }, undefined), true, 'no strip: master level');
  assert.equal(hoerbar({ staerke: 0.5, pegel_db: 0.3 }, { staerke: 0.9, pegel_db: 0.2 }), false, 'with a strip the master level is not asked');
});

test('platzWort: master word, else strip word, else louder or quieter', () => {
  assert.equal(platzWort('warmer', { wort: 'darker', pegel_db: 3 }), 'warmer');
  assert.equal(platzWort('', { wort: 'darker', pegel_db: 3 }), 'darker');
  assert.equal(platzWort('', { wort: '', pegel_db: -4 }), 'quieter');
  assert.equal(platzWort('', { wort: '', pegel_db: 1.5 }), 'louder');
  assert.equal(platzWort('', { wort: '', pegel_db: 1.4 }), '');
  assert.equal(platzWort('', undefined), '');
});
