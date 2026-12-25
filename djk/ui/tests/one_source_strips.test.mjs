// The place letters, strip lists and player actions of the page server come from the pult module (strand one-source-page, task T7).
// The values below are today's values: the test is green before and after the rewrite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pultChainExtraSlots, pultChainStrips } from '../../contract/pult.ts';

test('SLOTS are the place letters and normierePlatz maps letters and place numbers to them', async () => {
  const { SLOTS, normierePlatz, slotPlatz, platzSlot } = await import('../project/live.ts');
  assert.deepEqual([...SLOTS], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
  const eingaben = ['A', 'D', 'E', 'a', 1, 4, 5, 0, '1', '4', '5', '01', '10', 1.5, null, 'L', 9, 'I'];
  assert.deepEqual(eingaben.map(normierePlatz),
    ['A', 'D', 'E', undefined, 'A', 'D', 'E', undefined, 'A', 'D', 'E', undefined, undefined, undefined, undefined, 'L', 'L', undefined]);
  assert.deepEqual(SLOTS.map(slotPlatz), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map(platzSlot), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
});

test('AUFBAU_KANAELE are the four container strips', async () => {
  const { AUFBAU_KANAELE } = await import('../setup.ts');
  assert.deepEqual([...AUFBAU_KANAELE], ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1']);
});

test('EFFEKT_KANAELE start with the container strips, the send returns and the master; KONSOLE_PLAETZE name the place letters', async () => {
  const { EFFEKT_KANAELE } = await import('../graphs.ts');
  assert.deepEqual(EFFEKT_KANAELE.slice(0, 12), ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'fx/3', 'fx/4', 'master']);
  assert.equal(EFFEKT_KANAELE[12], 'erz/1');
  const { KONSOLE_PLAETZE } = await import('../graph_platz_table.ts');
  assert.deepEqual(KONSOLE_PLAETZE.filter((x) => (x.slot ?? 1) === 1).map((x) => x.ref), [...['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L'], 'fx/3', 'fx/4', 'master']);
  assert.deepEqual(KONSOLE_PLAETZE.filter((x) => x.slot > 1).map((x) => x.id), [...pultChainExtraSlots]);   // the further slots of the effect chains follow
});

test('learn targets: deck actions per player, blend targets per place letter', async () => {
  const z = await import('../areas/learn/targets.ts');
  assert.equal(z.AKTIONS_PFADE.length, 72);
  assert.equal(z.AKTIONS_PFADE[0], 'deck/1/play');
  assert.equal(z.AKTIONS_PFADE[z.AKTIONS_PFADE.length - 1], 'deck/4/slip');
  assert.deepEqual([...z.BLEND_PFADE], ['A', 'B', 'C', 'D'].flatMap((o) => ['drums', 'bass'].map((s) => `modul/${o}/blend/${s}`)));
  assert.equal(z.blendName('modul/C/blend/drums'), 'Blend Drums, module C');
  assert.equal(z.blendName('modul/E/blend/drums'), null, 'a module place takes no module');
  assert.equal(z.blendName('modul/L/blend/drums'), null, 'the place of the loop player takes none either');
  // the expression is rebuilt from the place letters: same matches and same groups as the frozen `^modul/([A-D])/blend/(<stems>)$`
  const frozen = /^modul\/([A-D])\/blend\/(drums|bass|other|vocals|guitar|piano)$/;
  for (const p of ['modul/A/blend/drums', 'modul/D/blend/piano', 'modul/E/blend/drums', 'modul/a/blend/drums', 'modul/AB/blend/bass',
    'modul/A/blend/kick', 'modul//blend/drums', 'modul/B/blend/drums/', 'xmodul/B/blend/bass', ...z.BLEND_PFADE]) {
    assert.deepEqual(z.BLEND.exec(p)?.slice(0), frozen.exec(p)?.slice(0), p);
  }
});

test('the default sound snapshot captures every effect chain and the two melodic streams', async () => {
  const { BK_KANAELE } = await import('../project/modular.ts');
  assert.deepEqual(BK_KANAELE.filter((d) => d.vorgabe).map((d) => d.kanal), [...pultChainStrips, ...pultChainExtraSlots, 'erz/2', 'erz/3']);
});

test('PLAETZE of the sound round are the place letters', async () => {
  const { PLAETZE, istPlatz } = await import('../project/sound_runde_contract.ts');
  assert.deepEqual([...PLAETZE], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L']);
  assert.equal(istPlatz('B'), true);
  assert.equal(istPlatz('E'), true);
  assert.equal(istPlatz('I'), false);
});
