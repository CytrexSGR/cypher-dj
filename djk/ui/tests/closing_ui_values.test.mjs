// Characterization of the page server and project files of train G (closing, U-T1): every value read from the source equals the literal it replaced.
// The lists below were recorded on the code before the change (the literal regexes and numbers); the tests pass before and after.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pultContainerPlayer, pultPlaceKinds, pultPlaceNumbers } from '../../contract/pult.ts';
import { kompAbweichend, WERKZEUG_PFAD } from '../server_kopf.ts';
import { routingMatrix } from '../project/routing_matrix.ts';
import { fuehreAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { uebernimmMixer } from '../areas/proj/session_playback.ts';
import { kanalArtVon } from '../presets/apply.ts';
import { standardRolle } from '../areas/live/gewissen.ts';
import { klassiere } from '../areas/live/regie.ts';

const HEADS = [];
for (const [kind, last] of [['deck', 10], ['pad', 3], ['erz', 17], ['bus', 5]]) for (let n = 0; n <= last; n++) HEADS.push(`${kind}/${n}`);
const TAILS = ['komp/schwelle', 'komp/sc', 'gate/an', 'util/balance', 'mb/an', 'lim/decke'];
const CORPUS = [...HEADS.flatMap((h) => TAILS.map((t) => `${h}/${t}`)), 'spektrum/kanal', 'master/komp/an'];

const KOMP_ABWEICHEND = [
  'deck/1/komp/schwelle',
  'deck/1/komp/sc',
  'deck/2/komp/schwelle',
  'deck/2/komp/sc',
  'deck/3/komp/schwelle',
  'deck/3/komp/sc',
  'deck/4/komp/schwelle',
  'deck/4/komp/sc',
  'pad/1/komp/schwelle',
  'pad/1/komp/sc',
  'pad/2/komp/schwelle',
  'pad/2/komp/sc',
  'erz/1/komp/schwelle',
  'erz/1/komp/sc',
  'erz/2/komp/schwelle',
  'erz/2/komp/sc',
  'erz/3/komp/schwelle',
  'erz/3/komp/sc',
  'erz/4/komp/schwelle',
  'erz/4/komp/sc',
  'erz/5/komp/schwelle',
  'erz/5/komp/sc',
  'erz/6/komp/schwelle',
  'erz/6/komp/sc',
  'erz/7/komp/schwelle',
  'erz/7/komp/sc',
  'erz/8/komp/schwelle',
  'erz/8/komp/sc',
];
const WERKZEUG = [
  'deck/1/gate/an',
  'deck/1/util/balance',
  'deck/1/mb/an',
  'deck/1/lim/decke',
  'deck/2/gate/an',
  'deck/2/util/balance',
  'deck/2/mb/an',
  'deck/2/lim/decke',
  'deck/3/gate/an',
  'deck/3/util/balance',
  'deck/3/mb/an',
  'deck/3/lim/decke',
  'deck/4/gate/an',
  'deck/4/util/balance',
  'deck/4/mb/an',
  'deck/4/lim/decke',
  'pad/1/gate/an',
  'pad/1/util/balance',
  'pad/1/mb/an',
  'pad/1/lim/decke',
  'pad/2/gate/an',
  'pad/2/util/balance',
  'pad/2/mb/an',
  'pad/2/lim/decke',
  'erz/1/gate/an',
  'erz/1/util/balance',
  'erz/1/mb/an',
  'erz/1/lim/decke',
  'erz/2/gate/an',
  'erz/2/util/balance',
  'erz/2/mb/an',
  'erz/2/lim/decke',
  'erz/3/gate/an',
  'erz/3/util/balance',
  'erz/3/mb/an',
  'erz/3/lim/decke',
  'erz/4/gate/an',
  'erz/4/util/balance',
  'erz/4/mb/an',
  'erz/4/lim/decke',
  'erz/5/gate/an',
  'erz/5/util/balance',
  'erz/5/mb/an',
  'erz/5/lim/decke',
  'erz/6/gate/an',
  'erz/6/util/balance',
  'erz/6/mb/an',
  'erz/6/lim/decke',
  'erz/7/gate/an',
  'erz/7/util/balance',
  'erz/7/mb/an',
  'erz/7/lim/decke',
  'bus/1/gate/an',
  'bus/1/util/balance',
  'bus/1/mb/an',
  'bus/1/lim/decke',
  'bus/2/gate/an',
  'bus/2/util/balance',
  'bus/2/mb/an',
  'bus/2/lim/decke',
  'bus/3/gate/an',
  'bus/3/util/balance',
  'bus/3/mb/an',
  'bus/3/lim/decke',
  'bus/4/gate/an',
  'bus/4/util/balance',
  'bus/4/mb/an',
  'bus/4/lim/decke',
  'spektrum/kanal',
];

test('server_kopf regexes keep their accepted set', () => {
  assert.deepEqual(CORPUS.filter((p) => kompAbweichend(p, 99)), KOMP_ABWEICHEND);
  assert.deepEqual(CORPUS.filter((p) => WERKZEUG_PFAD.test(p)), WERKZEUG);
});

test('routing keys: the stream key options of a stage are erz/1..4', () => {
  let p = neuesProjekt('T');
  p = fuehreAus(p, { befehl: 'spur_neu', art: 'audio', name: 'T1' }).projekt;
  p = fuehreAus(p, { befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'komp' }).projekt;
  const id = p.spuren[0].inserts[0].id;
  const m = routingMatrix(p, id);
  const optionen = m.straenge.flatMap((s) => s.stufen).find((s) => s.insert_id === id).optionen;
  assert.deepEqual(optionen.filter((o) => o.quelle === 'erz').map((o) => o.nr), [1, 2, 3, 4]);
  // a deck key names a place: the key rules allow the places that have a player (the loop player is keyed through its track or group)
  const regeln = JSON.parse(fs.readFileSync(new URL('../../../docs/interfaces/schluessel_regeln.json', import.meta.url), 'utf8'));
  const arten = regeln.dj.erlaubt.find((r) => r.quelle === 'deck').je_art;
  const plaetze = pultPlaceKinds.flatMap((art, i) => (arten.includes(art) ? [i + 1] : []));
  assert.deepEqual(plaetze, pultPlaceNumbers.filter((n) => pultContainerPlayer[n - 1] !== null), 'the places with a player; E to H and L have none to tap');
  const decks = optionen.filter((o) => o.quelle === 'deck');
  assert.deepEqual(decks.map((o) => o.nr), pultPlaceKinds.map((_, i) => i + 1), 'every place is listed');
  assert.deepEqual(decks.filter((o) => o.erlaubt).map((o) => o.nr), plaetze);
  for (const o of decks.filter((d) => !d.erlaubt)) assert.equal(o.grund, 'sidechain_quelle', `deck/${o.nr}`);
});

test('session regler list: the sends of a track and a group go to 1..4', () => {
  const asked = [];
  const self = { lage: { reglerWert: (pfad) => { asked.push(pfad); return null; } } };
  const o = { projekt: { spuren: [{ nr: 1 }], gruppen: [{ nr: 1 }], returns: [] } };
  uebernimmMixer.call(self, o);
  assert.deepEqual(asked.filter((p) => /\/send\//.test(p)),
    ['spur/1/send/1', 'spur/1/send/2', 'spur/1/send/3', 'spur/1/send/4', 'grp/1/send/1', 'grp/1/send/2', 'grp/1/send/3', 'grp/1/send/4']);
});

test('preset source channels: erz/1..7, 9, 10 are sources, others are not', () => {
  for (const k of ['erz/1', 'erz/2', 'erz/3', 'erz/4', 'erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10']) assert.equal(kanalArtVon(k), 'quelle', k);
  for (const k of ['erz/8', 'erz/11', 'erz/0', 'erz/12', 'erz/16']) assert.equal(kanalArtVon(k), null, k);
});

test('stream roles: a stream entry without a graph', () => {
  const rolle = (strom) => standardRolle({ strom, ziel: null, graph: null });
  assert.equal(rolle(1), 'geruest');
  assert.equal(rolle(2), 'bass');
  assert.equal(rolle(3), 'figur');
  assert.equal(rolle(5), 'figur');
});

test('regie targets: the place number of a strip path', () => {
  const W = { stromName: () => null, maschinenName: () => null, reglerAlt: () => null };
  const ziel = (pfad) => klassiere({ methode: 'POST', pfad: '/regler', status: 200, quelle: 'cypher', koerper: { pfad, nach: 0.5 }, antwort: { ok: true }, t: 1 }, W).ziel;
  assert.equal(ziel('deck/1/fader').platz, 1);
  assert.equal(ziel('deck/2/fader').platz, 2);
  assert.equal(ziel('pad/1/fader').platz, 3);
  assert.equal(ziel('pad/2/fader').platz, 4);
  assert.equal('platz' in ziel('bus/1/fader'), false);
});
