// node --test tests/pult_follow_bounds.test.mjs: the range checks of the stand-in answer as before while they read the generated
// membership functions and tables (decks, container source, erzeuger streams and pads, live keys, latency target, rec inputs, insert hosts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { arbeitsbestand, sende } from './help.mjs';
import { pultPlaces } from '../../pult.ts';

const cfg = { arbeitsbestand: arbeitsbestand() };
const GRUND_AUSSERHALB = 'ausserhalb_bereich';

// Sends each [osc, reason] case with its own id; the answer per case is the reason of its refusal (status 6) or null when none was given.
function fahreFaelle(faelle) {
  const schritte = faelle.map(([osc], i) => sende(1000 + 500 * i, [osc[0], osc[1], 100 + i, ...osc.slice(3)]));
  const r = fahre(schritte, { cfg });
  assert.ok(r.ok, r.fehler.join('\n'));
  return faelle.map(([osc], i) => {
    const refusal = r.log.find((m) => m.adresse === '/q' && Number(m.werte[0]) === 100 + i && m.werte[2] === 6);
    return { osc, grund: refusal ? refusal.werte[5] : null };
  });
}

function pruefe(faelle, erwartet) {
  const out = fahreFaelle(faelle);
  out.forEach((o, i) => {
    const [, soll] = faelle[i];
    const label = `${o.osc[0]} ${JSON.stringify(o.osc.slice(3))}`;
    if (soll === null) assert.notEqual(o.grund, erwartet, `${label} must not be refused with ${erwartet}`);
    else assert.equal(o.grund, soll, label);
  });
}

test('pult_follow_bounds: /k/deck/entladen takes decks 1..4 and refuses 0 and 5 as unbekanntes_deck', () => {
  const f = (d, soll) => [['/k/deck/entladen', 'hsi', 0, 'leitstand', d], soll];
  pruefe([f(0, 'unbekanntes_deck'), f(5, 'unbekanntes_deck'), f(4, null)], 'unbekanntes_deck');
});

test('pult_follow_bounds: the deck table holds null at 0 and the four decks', () => {
  const r = fahre([], { cfg });
  assert.equal(r.kern.decks.length, 5);
  assert.equal(r.kern.decks[0], null);
  assert.ok(r.kern.decks.slice(1).every((d) => d !== null));
});

test('pult_follow_bounds: /k/container/quelle takes the containers of the places and refuses the one behind them', () => {
  const f = (c, soll) => [['/k/container/quelle', 'hsii', 0, 'andreas', c, 1], soll];
  pruefe([f(pultPlaces, null), f(pultPlaces + 1, GRUND_AUSSERHALB), f(0, GRUND_AUSSERHALB)], GRUND_AUSSERHALB);
});

test('pult_follow_bounds: /erz/strom takes streams 1..16 and the targets midi:1..4 and bk:', () => {
  const f = (s, z, soll) => [['/erz/strom', 'hsis', 0, 'leitstand', s, z], soll];
  pruefe([
    f(16, 'midi:4:1', null), f(1, 'midi:1:16', null), f(17, 'midi:4:1', GRUND_AUSSERHALB), f(0, 'midi:4:1', GRUND_AUSSERHALB),
    f(3, 'midi:5:1', GRUND_AUSSERHALB), f(3, 'midi:0:1', GRUND_AUSSERHALB), f(3, 'midi:4:17', GRUND_AUSSERHALB), f(3, 'bk:x', null),
  ], GRUND_AUSSERHALB);
});

test('pult_follow_bounds: /k/live/tasten takes stream 0 and the instrument streams only', () => {
  const f = (s, soll) => [['/k/live/tasten', 'hsi', 0, 'andreas', s], soll];
  const ok = [0, 2, 3, 5, 6, 7, 9, 10].map((s) => f(s, null));
  const nein = [1, 4, 8, 11].map((s) => f(s, GRUND_AUSSERHALB));
  pruefe([...ok, ...nein], GRUND_AUSSERHALB);
});

test('pult_follow_bounds: /k/latenz takes the alias streams and the four sends only', () => {
  const f = (z, soll) => [['/k/latenz', 'hssi', 0, 'leitstand', z, 128], soll];
  pruefe([
    f('erz/10', null), f('erz/1', null), f('fx/4', null), f('fx/1', null),
    f('erz/4', GRUND_AUSSERHALB), f('erz/8', GRUND_AUSSERHALB), f('fx/5', GRUND_AUSSERHALB), f('erz/01', GRUND_AUSSERHALB), f('erz/11', GRUND_AUSSERHALB),
  ], GRUND_AUSSERHALB);
});

test('pult_follow_bounds: /k/rec/spur takes the input codes of the table, tracks 1..128 and refuses the master as an arm', () => {
  const f = (spur, scharf, eingang, soll) => [['/k/rec/spur', 'hsiiiii', 0, 'andreas', spur, scharf, eingang, 0, 0], soll];
  pruefe([
    ...[4, 13, 17, 21, 24, 25, 29, 30].map((e) => f(1, 0, e, null)),
    ...[5, 14, 18, 31].map((e) => f(1, 0, e, GRUND_AUSSERHALB)),
    f(128, 0, 0, null), f(129, 0, 0, GRUND_AUSSERHALB), f(0, 0, 0, GRUND_AUSSERHALB),
    f(1, 1, 20, 'eingang_fehlt'),
  ], GRUND_AUSSERHALB);
});

test('pult_follow_bounds: /k/arr/ins_host and /k/arr/ins_mess take hosts 1..8 and refuse 9', () => {
  const host = (h, soll) => [['/k/arr/ins_host', 'hsii', 0, 'leitstand', h, 1], soll];
  const mess = (h, soll) => [['/k/arr/ins_mess', 'hsi', 0, 'leitstand', h], soll];
  pruefe([host(8, null), host(9, GRUND_AUSSERHALB), host(0, GRUND_AUSSERHALB), mess(9, GRUND_AUSSERHALB), mess(0, GRUND_AUSSERHALB)], GRUND_AUSSERHALB);
});
