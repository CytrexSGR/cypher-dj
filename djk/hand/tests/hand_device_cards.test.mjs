// graphen and the device cards: the list shows line and roles, role and genre filter it, one device by name brings its whole card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { graphenForm } from '../hand_graphs_knoepfe.ts';
import { deviceCards } from '../../ui/device_cards.ts';

const entry = (name, art) => ({ name, art, kategorie: null, text: 'catalogue text', card_line: 'the line the page reads', regler_namen: {} });
const answer = (graphen) => ({ code: 200, j: { graphen, uebersprungen: [], geladen: {} } });
const stock = () => answer([entry('synth-mono', 'instrument'), entry('drums-909', 'instrument'), entry('fx-space', 'effekt'), entry('my-own-graph', 'instrument')]);
const names = (r) => r.j.graphen.map((g) => g.name);

test('the list carries line and roles of a device with a card, and nothing extra for a graph without one', () => {
  const r = graphenForm(stock(), {});
  const mono = r.j.graphen[0];
  assert.equal(mono.line, deviceCards().get('synth-mono').line);
  assert.deepEqual(mono.roles, deviceCards().get('synth-mono').roles);
  assert.equal(mono.card, undefined);
  assert.deepEqual(Object.keys(r.j.graphen[3]).sort(), ['art', 'kategorie', 'name']);
  assert.deepEqual([r.j.zahl, r.j.gesamt], [4, 4]);
});

test('role and genre filter by the card, in any spelling, and combine with art and text', () => {
  assert.deepEqual(names(graphenForm(stock(), { role: 'kick' })), ['drums-909']);
  assert.deepEqual(names(graphenForm(stock(), { role: 'SEND' })), ['fx-space']);
  assert.deepEqual(names(graphenForm(stock(), { genre: 'Deep_House' })), ['fx-space']);
  assert.deepEqual(names(graphenForm(stock(), { genre: 'techno', art: 'instrument' })), ['synth-mono', 'drums-909']);
  assert.deepEqual(names(graphenForm(stock(), { role: 'bass', genre: 'acid' })), ['synth-mono']);
  assert.deepEqual(names(graphenForm(stock(), { text: 'hats' })), ['drums-909'], 'text searches the card as well');
  assert.equal(graphenForm(stock(), { role: 'no such role' }).j.zahl, 0);
});

test('one device by name brings the whole card; a graph without a card stays as it was', () => {
  const g = graphenForm(stock(), { name: 'synth-mono' }).j.graphen[0];
  assert.deepEqual(g.card, deviceCards().get('synth-mono'));
  assert.equal(g.card_line, undefined, 'the card already carries the line');
  assert.equal(graphenForm(stock(), { name: 'my-own-graph' }).j.graphen[0].card, undefined);
});

test('the whole stock fits into one answer', () => {
  const all = answer([...deviceCards().keys()].map((n) => entry(n, n.startsWith('fx-') || n.startsWith('space-') ? 'effekt' : 'instrument')));
  const bytes = JSON.stringify(graphenForm(all, {}).j).length;
  assert.ok(bytes < 48_000, `${bytes} bytes: shorten lines or roles`);
});
