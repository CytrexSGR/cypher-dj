// Wave 26 lane GEWISSEN W2: the counter per stream, its actions (role, praised, too much, factor), its verdicts, its hint and the default role.
// Pure counter with a clock the test sets; the route is in gewissen_route.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gewissen, GewissenFehler, standardRolle, urteilVon, SCHWELLEN } from '../areas/live/gewissen.ts';

const vorschlag = (n) => (n === 1 ? 'geruest' : 'figur');
function bau(takt = 100, zaehlt, unhoerbar) {
  const uhr = { takt };
  const g = new Gewissen({ takt: () => uhr.takt, zaehlt, unhoerbar });
  const spiel = (n, inhalt = `i${n}`) => g.muster(n, { text: `t${n}${inhalt}`, inhalt, spielt: true });
  return { uhr, g, spiel };
}
const fehler = (f, code, name) => assert.throws(f, (e) => e instanceof GewissenFehler && e.code === code && e.fehler === name, `${name} ${code}`);

test('the verdict follows the thresholds 24, 48 and 72', () => {
  assert.deepEqual([0, 23, 24, 47, 48, 71, 72, 600].map(urteilVon), ['frisch', 'frisch', 'faellig', 'faellig', 'ruhen', 'ruhen', 'ueberfaellig', 'ueberfaellig']);
  assert.deepEqual(SCHWELLEN, { faellig: 24, ruhen: 48, ueberfaellig: 72 });
});

test('the stand is sorted downwards by counter and carries the fields of the answer', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(1); uhr.takt = 110; spiel(5); spiel(3);   // 5 and 3 join 10 bars into the piece: they count as having been out
  g.rolle(5, 'lead'); g.rolle(3, 'textur');
  uhr.takt = 120;
  const st = g.stand(vorschlag);
  assert.deepEqual(st.stand.map((z) => [z.strom, z.gewissen]), [[5, 30], [1, 12], [3, 6]]);   // 10 x 3 | 20 x 0.4 x 1.5 (never out) | 10 x 0.6
  assert.deepEqual(Object.keys(st.stand[0]).sort(), ['gewicht', 'gewissen', 'material_seit_takt', 'nie_aus', 'quelle', 'rolle', 'rolle_quelle', 'strom', 'takte_alt', 'urteil']);
  assert.deepEqual([st.takt, st.quelle, st.faktor, st.schwellen], [120, 'seit_start', 1, SCHWELLEN]);
});

test('a role that was never set is guessed (vermutet), a set one is kept (gesetzt)', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(5); uhr.takt = 105;
  assert.equal(g.stand(vorschlag).stand[0].rolle_quelle, 'vermutet');
  g.rolle(5, 'lead');
  const z = g.stand(vorschlag).stand[0];
  assert.deepEqual([z.rolle, z.rolle_quelle, z.gewicht], ['lead', 'gesetzt', 3]);
});

test('rolle: a wrong name is refused with 400 and nothing changes', () => {
  const { g, spiel } = bau(100);
  spiel(5);
  fehler(() => g.rolle(5, 'solo'), 400, 'rolle');
  fehler(() => g.rolle(5, undefined), 400, 'rolle');
  assert.equal(g.stand(vorschlag).stand[0].rolle_quelle, 'vermutet');
});

test('gelobt: every counter of a playing stream goes to 0 and counts on from now; the sources say gelobt', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(2); spiel(5); g.rolle(5, 'lead');
  uhr.takt = 200;
  assert.ok(g.stand(vorschlag).stand.every((z) => z.gewissen > 70));
  g.gelobt();
  let st = g.stand(vorschlag);
  assert.ok(st.stand.every((z) => z.gewissen === 0 && z.urteil === 'frisch' && z.quelle === 'gelobt'), JSON.stringify(st.stand));
  uhr.takt = 210;
  st = g.stand(vorschlag);
  assert.equal(st.stand.find((z) => z.strom === 5).takte_alt, 10);
  assert.match(st.zeile, /^Stream 5/);
});

test('gelobt does not make a stream out that never was: the surcharge stays', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(5); g.rolle(5, 'lead'); uhr.takt = 150; g.gelobt(); uhr.takt = 160;
  const z = g.stand(vorschlag).stand[0];
  assert.deepEqual([z.nie_aus, z.gewissen], [true, 45]);
});

test('zu_viel: the stream is at 72 at once, grows on from there, and a change of material clears it', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(6); g.rolle(6, 'textur'); uhr.takt = 110;
  assert.equal(g.stand(vorschlag).stand[0].gewissen, 9);   // 10 x 0.6 x 1.5 (never out)
  g.zuViel(6);
  let z = g.stand(vorschlag).stand[0];
  assert.deepEqual([z.gewissen, z.urteil], [72, 'ueberfaellig']);
  uhr.takt = 300;
  z = g.stand(vorschlag).stand[0];
  assert.equal(z.gewissen, Math.round(200 * 0.6 * 1.5), 'the real count passes the floor');
  g.muster(6, { text: 'other', inhalt: 'x', spielt: true });
  assert.equal(g.stand(vorschlag).stand[0].gewissen, 0);
});

test('zu_viel: a silent or unknown stream answers 409, a stream outside 1 to 12 is the route\'s 400', () => {
  const { g, spiel } = bau(100);
  spiel(2);
  g.muster(4, { text: 'silence', inhalt: null, spielt: false });
  fehler(() => g.zuViel(4), 409, 'strom_still');
  fehler(() => g.zuViel(8), 409, 'strom_still');
});

test('faktor scales every counter; out of its range it is refused with 400', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(2); g.rolle(2, 'bass'); uhr.takt = 140;
  assert.equal(g.stand(vorschlag).stand[0].gewissen, 60);   // 40 x 1.0 x 1.5
  g.faktor(2);
  let st = g.stand(vorschlag);
  assert.deepEqual([st.faktor, st.stand[0].gewissen], [2, 120]);
  g.faktor(0.5);
  assert.equal(g.stand(vorschlag).stand[0].gewissen, 30);
  for (const w of [0, 0.2, 4.5, -1, NaN, '2', null]) fehler(() => g.faktor(w), 400, 'faktor');
  assert.equal(g.stand(vorschlag).faktor, 0.5);
});

test('a silent stream is not counted, a stream that plays again starts at 0', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(2); spiel(5);
  uhr.takt = 200;
  g.muster(5, { text: 'silence', inhalt: null, spielt: false });
  assert.deepEqual(g.stand(vorschlag).stand.map((z) => z.strom), [2]);
  uhr.takt = 220;
  spiel(5);
  const z = g.stand(vorschlag).stand.find((x) => x.strom === 5);
  assert.deepEqual([z.takte_alt, z.gewissen, z.nie_aus], [0, 0, false]);
});

test('without a clock the stand is empty and says nothing; the filter hides streams the page server does not count', () => {
  const uhr = { takt: null };
  const g = new Gewissen({ takt: () => uhr.takt, zaehlt: (n) => n !== 9 });
  g.muster(5, { text: 'a', inhalt: 'a', spielt: true });
  let st = g.stand(vorschlag);
  assert.deepEqual([st.takt, st.stand, st.zeile], [null, [], null]);
  uhr.takt = 50; g.muster(9, { text: 'b', inhalt: 'b', spielt: true });
  uhr.takt = 100;
  st = g.stand(vorschlag);
  assert.deepEqual(st.stand.map((z) => z.strom), [5]);
  assert.equal(st.stand[0].takte_alt, 50, 'the first sight with a clock starts the age');
});

test('the line names the highest counter; when nothing is due it says so with the number', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(1); uhr.takt = 110;
  assert.equal(g.stand(vorschlag).zeile, 'Nothing is due: the highest counter is stream 1 (geruest) at 6 of 24.');
  assert.equal(bau().g.stand(vorschlag).zeile, null);
  uhr.takt = 400; g.rolle(1, 'geruest');
  assert.match(g.stand(vorschlag).zeile, /^Stream 1 \(geruest\) is next: 300 bars on the same material, counter 180 \(overdue\); its turn means a change of its filter, figure or role; the beat frame is not taken out\.$/);
});

test('the hint names the highest OTHER overdue stream, last of all, and none when only the written stream is overdue', () => {
  const { uhr, g, spiel } = bau(100);
  spiel(5); spiel(7); g.rolle(5, 'lead'); g.rolle(7, 'perkussion');
  uhr.takt = 130;   // lead 30 x 3 x 1.5 = 135, perkussion 30 x 0.8 x 1.5 = 36
  assert.equal(g.hinweis(null, vorschlag), 'stream 5 (lead) has played the same material for 30 bars (135): its turn before a new colour; a lead rests, take it out for a block');
  assert.equal(g.hinweis(5, vorschlag), null, 'stream 7 is only at 36: not overdue');
  assert.equal(g.hinweis(7, vorschlag), g.hinweis(null, vorschlag));
  uhr.takt = 300;   // 7: 200 x 0.8 x 1.5 = 240
  assert.match(g.hinweis(5, vorschlag), /^stream 7 \(perkussion\) has played the same material for 200 bars \(240\)/);
});

test('standardRolle: from the kind of the stream (kit, instrument graph) and else from its number', () => {
  const e = (strom, ziel, graph) => standardRolle({ strom, ziel, graph });
  assert.equal(e(1, 'kit:808', null), 'geruest');
  assert.equal(e(5, null, 'lead-fm'), 'lead');
  assert.equal(e(2, null, 'bass-sub'), 'bass');
  assert.equal(e(6, null, 'pad-air'), 'textur');
  assert.equal(e(7, null, 'percussion-metal'), 'perkussion');
  assert.equal(e(7, null, 'drums-kick'), 'geruest');
  assert.equal(e(3, null, 'hypno-figur'), 'figur');
  assert.deepEqual([e(1, null, null), e(2, null, null), e(3, null, null)], ['geruest', 'bass', 'figur']);
});

test('a voice behind a closed fader is marked unhoerbar and is never the one named: not in the hint, not in the line', () => {
  const zu = new Set([5]);
  const { uhr, g, spiel } = bau(100, undefined, (n) => zu.has(n));
  spiel(1); uhr.takt = 110; spiel(5); spiel(3);
  g.rolle(5, 'lead'); g.rolle(3, 'textur');
  uhr.takt = 140;   // 5: 30 x 3 = 90, overdue by the count
  const st = g.stand(vorschlag);
  assert.deepEqual(st.stand.map((z) => [z.strom, z.urteil, z.unhoerbar ?? false]), [[5, 'ueberfaellig', true], [1, 'faellig', false], [3, 'frisch', false]]);
  assert.equal(g.hinweis(null, vorschlag), null, 'the closed voice is not named');
  assert.match(st.zeile, /^Stream 1 \(geruest\) is next: /);
  zu.clear();
  assert.match(g.hinweis(null, vorschlag), /^stream 5 \(lead\) has played the same material for 30 bars/);
  assert.equal(g.stand(vorschlag).stand[0].unhoerbar, undefined, 'the field is only there when it says something');
});

// ---- the groove machines: a voice per place, its material is what its tracks play and where its knobs stand -----------------------------------------
test('a machine counts from its last pattern change or knob move, the same pattern launched again does not reset it, a stopped one leaves', () => {
  const { uhr, g } = bau(100);
  assert.equal(g.stand(vorschlag).machines, undefined, 'no machine, no field');
  g.machineRun(1, [2, 2], false);
  uhr.takt = 130;
  assert.deepEqual(g.stand(vorschlag).machines, [{ place: 1, patterns: [2], bars: 30, counter: 30, verdict: 'due', changed_by: 'start' }]);
  g.machineRun(1, [2, 2], false);   // the same pattern again: the core reports a new anchor, the music is the same
  assert.equal(g.stand(vorschlag).machines[0].bars, 30);
  g.machineRun(1, [2, 3], false);
  assert.deepEqual([g.stand(vorschlag).machines[0].bars, g.stand(vorschlag).machines[0].patterns, g.stand(vorschlag).machines[0].changed_by], [0, [2, 3], 'pattern']);
  uhr.takt = 150;
  g.machineKnobs(1, 2, { cutoff: 0.4 });
  assert.deepEqual([g.stand(vorschlag).machines[0].bars, g.stand(vorschlag).machines[0].changed_by], [0, 'knob']);
  uhr.takt = 160;
  g.machineKnobs(1, 2, { cutoff: 0.405 });   // not moved
  assert.equal(g.stand(vorschlag).machines[0].bars, 10);
  g.machineKnobs(1, 2, { cutoff: 0.6 });
  assert.equal(g.stand(vorschlag).machines[0].bars, 0);
  uhr.takt = 170;
  g.machineRun(1, [2, 3], true);   // the playing cell was edited
  assert.deepEqual([g.stand(vorschlag).machines[0].bars, g.stand(vorschlag).machines[0].changed_by], [0, 'pattern']);
  uhr.takt = 180;
  g.machineRun(1, [2, 3], true);   // still waiting for the pass to end: no new change
  assert.equal(g.stand(vorschlag).machines[0].bars, 10);
  g.machineRun(1, [null, null], false);
  assert.equal(g.stand(vorschlag).machines, undefined);
  g.machineRun(1, [2, 3], false);
  assert.equal(g.stand(vorschlag).machines[0].bars, 0, 'it starts at 0 when it plays again');
});

test('a machine is named in the line, the write hint and the call when it is the one that stood longest; a closed strip leaves it out', () => {
  const zu = new Set();
  const uhr = { takt: 100 };
  const g = new Gewissen({ takt: () => uhr.takt, machineClosed: (p) => zu.has(p) });
  g.machineRun(1, [2, 2], false);
  g.muster(5, { text: 't5', inhalt: 'i5', spielt: true });
  uhr.takt = 190;
  g.rolle(5, 'textur');   // 90 x 0.6 x 1.5 = 81 against 90 for the machine
  const st = g.stand(vorschlag);
  assert.match(st.zeile, /^The machine on place 1 is next: 90 bars on patterns 2 without a pattern change or knob move, counter 90 \(overdue\)/);
  assert.match(g.hinweis(null, vorschlag), /^the machine on place 1 has run patterns 2 for 90 bars \(90\): launch another pattern or move a knob; the beat frame is not taken out$/);
  uhr.takt = 250;
  const ruf = g.ruf(vorschlag, null);
  assert.deepEqual([ruf.strom, ruf.place, ruf.takte_alt, ruf.gewissen], [undefined, 1, 150, 150]);
  assert.match(ruf.zeile, /^the machine on place 1 has run patterns 2 for 150 bars \(150\), more than twice/);
  assert.equal(g.ruf(vorschlag, null)?.place, undefined, 'called once per window');
  zu.add(1);
  assert.equal(g.stand(vorschlag).machines[0].closed, true, 'still counted, marked');
  assert.match(g.stand(vorschlag).zeile, /^Stream 5 /);
  assert.match(g.hinweis(null, vorschlag), /^stream 5 /);
  zu.clear();
  g.gelobt();
  assert.equal(g.stand(vorschlag).machines[0].bars, 0);
});
