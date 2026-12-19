// The SOUND column of a Strudel voice puts its instrument in front of the controllers (strudel_sound.js): a touch of the voice reports {kanal}, the sample kit reports nothing.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let baueSoundStimme, meldeStimme, fokus, graphenGeladen, hostNamen;
const gesendet = [];
const warte = () => new Promise((r) => setImmediate(r));

before(async () => {
  installiere({ html: '' });
  ({ fokus } = await import('../public/controller_fokus.js'));
  ({ baueSoundStimme, meldeStimme } = await import('../public/strudel_sound.js'));
  ({ graphenGeladen, hostNamen } = await import('../public/graphs_view.js'));
  for (const k of ['erz/5', 'erz/6']) graphenGeladen[k] = 'synth-x';
  hostNamen['erz/9'] = 'Surge XT';
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
});

test('a pointerdown on the voice of stream 5 (graph loaded) reports erz/5, the same voice again does not repeat it', async () => {
  gesendet.length = 0;
  const s = baueSoundStimme(5);
  s.dispatch('pointerdown', { button: 0 });
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }]);
  s.dispatch('pointerdown', { button: 0 });
  await warte();
  assert.equal(gesendet.length, 1, 'already in front');
});
test('a touch of another voice moves the focus; a touch inside the voice (a child, as a knob) counts too', async () => {
  gesendet.length = 0;
  const a = baueSoundStimme(6), b = baueSoundStimme(9);   // 9: a host instrument, no graph
  a.dispatch('pointerdown');
  b.dispatch('pointerdown');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/6' }, { kanal: 'erz/9' }]);
  const kind = a.querySelectorAll('.sound-kopf')[0];
  kind.dispatch('pointerdown');   // bubbles to the voice, as the page does
  await warte();
  assert.deepEqual(gesendet.at(-1), { kanal: 'erz/6' });
});
test('the sample kit (erz/1) reports nothing: the focus stays at the last synth', async () => {
  gesendet.length = 0;
  const kit = baueSoundStimme(1);
  kit.dispatch('pointerdown');
  await warte();
  assert.deepEqual(gesendet, []);
});
test('a stream with nothing loaded (no graph, no host) reports nothing: the touch must not take the controller from the last synth', async () => {
  gesendet.length = 0;
  const leer = baueSoundStimme(10);
  leer.dispatch('pointerdown');
  await warte();
  assert.deepEqual(gesendet, []);
  graphenGeladen['erz/10'] = 'synth-y';   // loaded now: the same touch reports
  leer.dispatch('pointerdown');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/10' }]);
});
test('meldeStimme (a tab click or a touch of a stream row, strudel_module.js) moves the controller keys like the voice: a synth reports, the kit and an empty stream do not', async () => {
  gesendet.length = 0;
  meldeStimme('erz/1');   // the drum tab: the keys stay at the last synth
  meldeStimme('erz/7');   // nothing loaded on 7
  await warte();
  assert.deepEqual(gesendet, []);
  meldeStimme('erz/5');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }]);
  meldeStimme('erz/9');   // a host instrument
  await warte();
  assert.deepEqual(gesendet.at(-1), { kanal: 'erz/9' });
});
