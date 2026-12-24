// Group fader lane (W2-K1): the translator sends the fader lane of a group as gruppen[].auto in cypherdj-arr/3 (the version gate: a core from before the
// feature refuses /3 or the lane by name). A project without such a lane keeps /1 or /2 and the exact bytes of before; a live project stays /4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { uebersetze, WiedergabeFehler } from '../project/playback.ts';
import { pruefeProjekt, MAX_AUTO_PUNKTE } from '../project/model.ts';
import { fuehreAus, fuehreListeAus } from '../project/commands.ts';
import { specProjekt, kopie, livePlayer, SHA_A } from './support/project.mjs';

const opt = (extra = {}) => ({ nr: 1, audioOrdner: '/arbeit/arr/audio', frames: (sha) => (sha === SHA_A ? 2_000_000 : null), ...extra });
const mitGruppen = () => {
  let p = fuehreAus(pruefeProjekt(kopie(specProjekt())).projekt, { befehl: 'gruppenspur_neu', name: 'Drums' }).projekt;
  return fuehreAus(p, { befehl: 'gruppenspur_neu', name: 'Bass' }).projekt;
};
const mitLane = (punkte, gid) => {
  const p = mitGruppen();
  return fuehreAus(p, { befehl: 'auto_neu', strang_id: gid ?? p.gruppen[1].id, ziel: 'fader', punkte }).projekt;
};

test('wiedergabe_grp_fader_format3: a group fader lane makes the file /3 with gruppen[].auto in the track point format', () => {
  const w = uebersetze(mitLane([{ beat: 0, wert: -200 }, { beat: 8, wert: -6, form: 's' }, { beat: 8, wert: -12, form: 'sprung' }, { beat: 16, wert: 0 }]), opt());
  assert.equal(w.format, 'cypherdj-arr/3');
  const g = w.gruppen.find((x) => x.auto);
  assert.deepEqual(g.auto, [{ ziel: 'fader', punkte: [[0, -200, 0], [8, -6, 1], [8, -12, 2], [16, 0, 0]] }]);
  assert.equal(w.gruppen.filter((x) => 'auto' in x).length, 1, 'a group without a lane carries no field');
  assert.deepEqual(w.gruppen.map((x) => x.nr), [1, 2]);
});

test('wiedergabe_grp_fader_format3: the lane points count against 65536 (zu_gross), the limit itself passes', () => {
  const viele = (n) => Array.from({ length: n }, (_, i) => ({ beat: i, wert: 0 }));
  assert.equal(MAX_AUTO_PUNKTE, 65536);
  const p = mitLane([{ beat: 0, wert: 0 }]);
  p.gruppen[1].automation[0].punkte = viele(MAX_AUTO_PUNKTE - 1);
  p.gruppen[0].automation = [{ id: 'a8', ziel: 'fader', punkte: viele(1) }];
  assert.equal(uebersetze(p, opt()).format, 'cypherdj-arr/3', 'exactly the limit goes');
  p.gruppen[0].automation[0].punkte = viele(2);
  assert.throws(() => uebersetze(p, opt()), (e) => e instanceof WiedergabeFehler && e.grund === 'zu_gross', 'one more point refuses');
});

test('wiedergabe_ohne_grp_lane_bytegleich: without a group lane the file is /2, byte for byte as before; removing the lane gives the old bytes', () => {
  const p = mitGruppen();
  const w2 = uebersetze(p, opt());
  assert.equal(w2.format, 'cypherdj-arr/2');
  assert.equal(JSON.stringify(w2).includes('"auto"'), false);
  const mit = mitLane([{ beat: 0, wert: 0 }, { beat: 4, wert: -6 }]);
  const ohne = JSON.parse(JSON.stringify(mit));
  delete ohne.gruppen[1].automation;
  assert.equal(JSON.stringify(uebersetze(ohne, opt())), JSON.stringify(w2));
  assert.notEqual(JSON.stringify(uebersetze(mit, opt())), JSON.stringify(w2));
});

test('wiedergabe_grp_lane_live_bleibt_4: a live project stays /4 and carries the lane at the group', () => {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  p = fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 4, typ: 'seq' }]).projekt;
  const gid = p.gruppen.find((g) => g.seq).id;
  p = fuehreListeAus(p, [{ befehl: 'seq_folge_neu', gruppe_id: gid, name: 'Drums', geraet: { art: 'intern', name: 'bk', graph: 'drums-909', parameter: {} } }]).projekt;
  const mit = fuehreAus(p, { befehl: 'auto_neu', strang_id: gid, ziel: 'fader', punkte: [{ beat: 0, wert: -200 }, { beat: 8, wert: 0 }] }).projekt;
  const w = uebersetze(pruefeProjekt(JSON.parse(JSON.stringify(mit))).projekt, { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => null });
  assert.equal(w.format, 'cypherdj-arr/4');
  const deck = w.gruppen.find((g) => g.ausgang?.nr === 4);   // the SEQ deck; the loop player's group is in the playback too
  assert.deepEqual(deck.auto, [{ ziel: 'fader', punkte: [[0, -200, 0], [8, 0, 0]] }]);
  assert.deepEqual(deck.ausgang, { art: 'dj', nr: 4 });
});
