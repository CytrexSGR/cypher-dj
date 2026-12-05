// Wave 26 lane GEWISSEN W4: the worked table of the agent that kept the counter by hand (gewissen.md, "state of this session": bar 4891, tempo 130).
// Every number of that table is pinned here with a clock the test sets. A stream counts bars of the same material times the weight of its role; the
// identical rewrite of the metal hat does not reset it; the marimba that is only lowered still counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gewissen, GEWICHT } from '../areas/live/gewissen.ts';

const ROLLEN = { 1: 'geruest', 2: 'bass', 3: 'figur', 5: 'lead', 6: 'textur', 7: 'perkussion', 9: 'perkussion' };

/** The session as it went, up to bar `bis`: stream 4 carries the piece from bar 4257 and goes silent later, so that every other stream has been out for
 *  more than 8 bars when it joins (none of them is a "never out" stream: the table counts without that surcharge). */
function sitzung(bis = 4873) {
  const uhr = { takt: 4257 };
  const g = new Gewissen({ takt: () => uhr.takt });
  const schreib = (strom, text, inhalt) => g.muster(strom, { text, inhalt, spielt: true });
  for (const n of [1, 2, 3, 5, 6, 7, 9]) g.muster(n, { text: 'silence', inhalt: null, spielt: false });
  schreib(4, 'bridge', 'br');
  const schritte = [
    [4300, () => { for (const n of [1, 2, 3, 6, 9]) schreib(n, `old${n}`, `o${n}`); }],
    [4310, () => g.muster(4, { text: 'silence', inhalt: null, spielt: false })],
    [4601, () => schreib(7, 'metal hat', 'mh')],
    [4690, () => schreib(5, 'marimba and mozart cell', 'mm')],
    [4802, () => schreib(6, 'shaker, even 16ths', 'sh2')],
    [4873, () => { for (const n of [1, 2, 3, 9]) schreib(n, `new${n}`, `n${n}`); }],
  ];
  for (const [t, f] of schritte) if (t <= bis) { uhr.takt = t; f(); }
  for (const [n, r] of Object.entries(ROLLEN)) g.rolle(Number(n), r);
  uhr.takt = bis;
  return { uhr, g, schreib };
}
const vorschlag = () => 'figur';
const zeile = (st, n) => st.stand.find((z) => z.strom === n);

test('the table of the session at bar 4891: material since, bars old, counter and verdict per stream', () => {
  const { uhr, g, schreib } = sitzung();
  uhr.takt = 4891;
  schreib(7, 'metal hat', 'mh');   // min-e writes the metal hat again with the IDENTICAL pattern: no change of material
  const st = g.stand(vorschlag);
  const gelesen = st.stand.map((z) => [z.strom, z.rolle, z.gewicht, z.material_seit_takt, z.takte_alt, z.gewissen, z.urteil]);
  assert.deepEqual(gelesen, [
    [5, 'lead', 3.0, 4690, 201, 603, 'ueberfaellig'],
    [7, 'perkussion', 0.8, 4601, 290, 232, 'ueberfaellig'],
    [6, 'textur', 0.6, 4802, 89, 53, 'ruhen'],
    [3, 'figur', 1.5, 4873, 18, 27, 'faellig'],
    [2, 'bass', 1.0, 4873, 18, 18, 'frisch'],
    [9, 'perkussion', 0.8, 4873, 18, 14, 'frisch'],
    [1, 'geruest', 0.4, 4873, 18, 7, 'frisch'],
  ]);
  assert.equal(st.takt, 4891);
  assert.deepEqual(st.schwellen, { faellig: 24, ruhen: 48, ueberfaellig: 72 });
  assert.equal(st.quelle, 'seit_start');
  assert.equal(st.faktor, 1);
  assert.ok(st.stand.every((z) => z.nie_aus === false), 'every stream has been out at some point of the piece');
  assert.match(st.zeile, /^Stream 5 \(lead\) is next: 201 bars on the same material, counter 603 \(overdue\); its turn means it rests/);
});

test('the identical rewrite does not reset: the metal hat stays at 290 bars, whatever the number of rewrites; another figure does reset it', () => {
  const { uhr, g, schreib } = sitzung();
  for (const t of [4880, 4891]) { uhr.takt = t; schreib(7, 'metal hat', 'mh'); }
  assert.equal(zeile(g.stand(vorschlag), 7).takte_alt, 290);
  uhr.takt = 4892;
  schreib(7, 'metal hat, other figure', 'mh2');
  const z = zeile(g.stand(vorschlag), 7);
  assert.deepEqual([z.material_seit_takt, z.takte_alt, z.gewissen, z.urteil], [4892, 0, 0, 'frisch']);
});

test('the lowered marimba still counts: nothing but a change of material moves its counter', () => {
  const { uhr, g } = sitzung(4801);   // the fader of stream 5 goes down 20 dB over 32 bars from here: the book is told nothing
  assert.equal(zeile(g.stand(vorschlag), 5).gewissen, 333);
  uhr.takt = 4891;
  const z = zeile(g.stand(vorschlag), 5);
  assert.deepEqual([z.takte_alt, z.gewissen, z.urteil], [201, 603, 'ueberfaellig']);
});

test('a stream that has never been out counts 1.5 times: the lead of the table, without its break', () => {
  const uhr = { takt: 100 };
  const g = new Gewissen({ takt: () => uhr.takt });
  g.muster(5, { text: 'note("c4 e4")', inhalt: 'a', spielt: true });
  g.rolle(5, 'lead');
  uhr.takt = 110;
  const z = g.stand(vorschlag).stand[0];
  assert.deepEqual([z.takte_alt, z.nie_aus, z.gewicht, z.gewissen], [10, true, GEWICHT.lead, 45]);
  assert.equal(g.stand(vorschlag).stand[0].urteil, 'faellig');
});

test('the same lead, out for 8 bars once, counts without the surcharge', () => {
  const uhr = { takt: 100 };
  const g = new Gewissen({ takt: () => uhr.takt });
  g.muster(1, { text: 'kick', inhalt: 'k', spielt: true });
  g.muster(5, { text: 'silence', inhalt: null, spielt: false });
  uhr.takt = 108;
  g.muster(5, { text: 'note("c4 e4")', inhalt: 'a', spielt: true });
  g.rolle(5, 'lead');
  uhr.takt = 118;
  const z = zeile(g.stand(vorschlag), 5);
  assert.deepEqual([z.takte_alt, z.nie_aus, z.gewissen], [10, false, 30]);
});
