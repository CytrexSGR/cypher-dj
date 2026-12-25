// F3 T4: the project tools build their slot, container, strip and input texts from the console lists. Every value is pinned with today's literals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WERKZEUGE_PROJ, stromAufnehmen } from '../hand_proj.ts';
import { WERKZEUGE_PROJ_CLIPS } from '../hand_proj_clips.ts';
import { projLageForm } from '../hand_state_kompakt.ts';
import { langTextVon } from '../commands_help.ts';

const tool = (list, name) => {
  const t = list.find((x) => x.name === name);
  assert.ok(t, name);
  return t;
};

test('modul_einsetzen: the slot schema and the placement sentence', () => {
  const t = tool(WERKZEUGE_PROJ, 'modul_einsetzen');
  assert.deepEqual(t.inputSchema.properties.slot, {
    enum: ['A', 'B', 'C', 'D', 1, 2, 3, 4],
    description: 'place A, B, C or D, or 1, 2, 3 or 4 (A deck/1, B deck/2, C pad/1, D pad/2)',
  });
  assert.ok(t.description.includes('(slot A, B, C or D = place 1, 2, 3 or 4, A deck/1, B deck/2, C pad/1, D pad/2; default the first free place whose channel is closed, order C, D, A, B)'));
});

test('graph_studio: container enum and the container, bus, send and strip texts', () => {
  const t = tool(WERKZEUGE_PROJ, 'graph_studio');
  assert.deepEqual(t.inputSchema.properties.container, { type: 'string', enum: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], description: 'with ebene modul' });
  assert.ok(t.description.includes('with the containers A..L (name = module type'));
  assert.ok(t.description.includes('bus/1..4, fx/1..4, master and cue'));
  assert.ok(t.description.includes('ebene "modul" with container A|B|C|D|E|F|G|H:'));
  assert.ok(t.description.includes('(a graph slot id: deck/1, deck/2, pad/1, pad/2, place/5, place/6, place/7, place/8, loops/1, fx/3, fx/4, master, strom/<n>'));
});

test('proj_aufnahme: the internal input names in the short and the long text', () => {
  const t = tool(WERKZEUGE_PROJ, 'proj_aufnahme');
  const names = 'name: erz/1|erz/2|erz/3|erz/5|erz/6|erz/7|pad/1|pad/2|deck/1|deck/2|place/5|place/6|place/7|place/8|loops/1}';
  assert.ok(t.description.includes(names));
  assert.ok(langTextVon('proj_aufnahme').includes(names));
});

test('proj_bk: the strips of the graph slots in the description', () => {
  const t = tool(WERKZEUGE_PROJ_CLIPS, 'proj_bk');
  assert.ok(t.description.includes('sits on erz/2, erz/3, deck/1|2, pad/1|2, place/5|6|7|8, loops/1 (fx/3, fx/4 on request)'));
  assert.ok(t.description.includes('default every effect chain, erz/2 and erz/3 that have a graph'));
  assert.ok(t.description.includes('one undo step "Cypher Modular: save sound"'));
});

test('stromAufnehmen: strom is 2 or 3 and nothing else', async () => {
  for (const strom of [1, 4, 5, 0, -2, 2.5, '2', '3', null, undefined, NaN, [2]]) {
    const a = await stromAufnehmen({ strom });
    assert.equal(a.code, 400, String(strom));
    assert.equal(a.j.fehler, 'strom', String(strom));
    assert.equal(a.j.text, 'strom must be 2 (bass, erz/2) or 3 (melody, erz/3)');
  }
  // 2 and 3 pass the first check and stop at the next one (takte missing)
  for (const strom of [2, 3]) {
    const a = await stromAufnehmen({ strom });
    assert.equal(a.code, 400);
    assert.equal(a.j.fehler, 'takte');
  }
});

test('projLageForm: at most 128 ids', () => {
  const zu = projLageForm({ code: 200, j: {} }, { spuren: Array.from({ length: 129 }, (_, i) => 's' + i) });
  assert.equal(zu.code, 400);
  assert.ok(String(JSON.stringify(zu.j)).includes('spuren is a list of at most 128 non-empty ids'));
  const ok = projLageForm({ code: 200, j: {} }, { spuren: Array.from({ length: 128 }, (_, i) => 's' + i) });
  assert.ok(!JSON.stringify(ok.j).includes('argument_ungueltig'));
});
