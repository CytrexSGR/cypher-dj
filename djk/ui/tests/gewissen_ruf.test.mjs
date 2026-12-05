// Wave 31 G2: a voice that is far overdue (its counter at least twice the overdue line, i.e. its age at least twice the bars at which its role is overdue)
// is called once per 16 bars, never when it is left alone on purpose or behind a closed fader. The counter's own method; the routes are tested in
// gewissen_ruf_route.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Gewissen, RUF_TAKTE, SEHR_UEBERFAELLIG, SCHWELLEN } from '../areas/live/gewissen.ts';

const vorschlag = () => 'figur';
function buch(opt = {}) {
  const uhr = { takt: 1 };
  const zu = new Set(opt.unhoerbar ?? []);
  const stumm = new Set(opt.ohneInstrument ?? []);
  const g = new Gewissen({ takt: () => uhr.takt, unhoerbar: (n) => zu.has(n), klingt: (n) => !stumm.has(n) });
  const schreib = (strom, text = `p${strom}`) => g.muster(strom, { text, inhalt: text, spielt: true });
  return { uhr, g, schreib, zu, stumm };
}

test('the line names the voice, its bars and what counts as its turn, and marks the voice as called', () => {
  const { uhr, g, schreib } = buch();
  schreib(2); g.rolle(2, 'bass');
  uhr.takt = 201;   // 200 bars x weight 1.0 x 1.5 (never out) = 300
  const r = g.ruf(vorschlag, null);
  assert.ok(r, 'a bass at 300 is far overdue');
  assert.deepEqual([r.strom, r.rolle, r.takte_alt, r.gewissen, r.grenze_takte], [2, 'bass', 200, 300, 48]);
  assert.match(r.zeile, /^stream 2 \(bass\) has played the same material for 200 bars \(300\)/);
  assert.match(r.zeile, /twice the 48 bars at which a bass is overdue/);
  assert.match(r.zeile, /a bass is not taken out, change its filter, figure or role/, 'what counts as its turn');
  assert.equal(g.ruf(vorschlag, null), null, 'the same bar: quiet');
});

test('once per 16 bars for the same voice, then again; the other voice is not held back by it', () => {
  const { uhr, g, schreib } = buch();
  schreib(2); g.rolle(2, 'bass');
  schreib(3); g.rolle(3, 'lead');
  uhr.takt = 301;
  assert.equal(g.ruf(vorschlag, null).strom, 3, 'the highest first (lead 300 x 3.0 x 1.5)');
  assert.equal(g.ruf(vorschlag, null).strom, 2, 'the second voice is its own call');
  assert.equal(g.ruf(vorschlag, null), null);
  uhr.takt = 301 + RUF_TAKTE - 1;
  assert.equal(g.ruf(vorschlag, null), null, '15 bars later: quiet');
  uhr.takt = 301 + RUF_TAKTE;
  assert.equal(g.ruf(vorschlag, null).strom, 3, '16 bars later: the voice is called again');
});

test('the line starts at twice the overdue line, not before', () => {
  const { uhr, g, schreib } = buch();
  schreib(2); g.rolle(2, 'bass');
  assert.equal(SEHR_UEBERFAELLIG, 2 * SCHWELLEN.ueberfaellig);
  uhr.takt = 1 + 95;   // 95 x 1.5 = 142.5 -> 143
  assert.equal(g.stand(vorschlag).stand[0].gewissen, 143);
  assert.equal(g.ruf(vorschlag, null), null, '143 is overdue, not far overdue');
  uhr.takt = 1 + 96;   // 144
  assert.equal(g.ruf(vorschlag, null).takte_alt, 96);
});

test('silence 1: a voice that is left alone on purpose is never called', () => {
  const { uhr, g, schreib } = buch();
  schreib(2); g.rolle(2, 'bass');
  uhr.takt = 201;
  g.lassen(2, 32);
  assert.equal(g.ruf(vorschlag, null), null);
  uhr.takt = 201 + 32;   // the window is over: the 32 bars never counted, the voice is at 200 bars - 0 .. still far overdue and called now
  assert.equal(g.ruf(vorschlag, null).strom, 2);
});

test('silence 2: a voice behind a closed fader is never called', () => {
  const { uhr, g, schreib, zu } = buch();
  schreib(2); g.rolle(2, 'bass');
  uhr.takt = 201;
  zu.add(2);
  assert.equal(g.ruf(vorschlag, null), null);
  zu.delete(2);
  assert.equal(g.ruf(vorschlag, null).strom, 2, 'positive control: with the fader open it speaks');
});

test('the stream being written is left out (ausser); a silent stream is not called', () => {
  const { uhr, g, schreib } = buch();
  schreib(2); g.rolle(2, 'bass');
  schreib(3); g.rolle(3, 'lead');
  uhr.takt = 301;
  assert.equal(g.ruf(vorschlag, 3).strom, 2, 'stream 3 is the one just written: only stream 2 is named');
  assert.equal(g.ruf(vorschlag, 3), null);
  g.muster(2, { text: 'silence', inhalt: null, spielt: false });
  assert.equal(g.ruf(vorschlag, null).strom, 3, 'positive control: stream 3 was left out only by ausser');
  g.muster(3, { text: 'silence', inhalt: null, spielt: false });
  uhr.takt = 301 + 40;
  assert.equal(g.ruf(vorschlag, null), null, 'a silent stream has no counter');
});

test('a clock that went back (the studio restarted) does not keep a voice quiet for the bars that mark was ahead', () => {
  const { uhr, g, schreib } = buch();
  schreib(3); g.rolle(3, 'lead');
  uhr.takt = 301;
  assert.equal(g.ruf(vorschlag, null).strom, 3);
  uhr.takt = 5;
  g.stand(vorschlag);   // the clock reads 5 < 301: every count restarts here
  uhr.takt = 40;        // 35 bars x 3.0 x 1.5 = 157: far overdue again, and the mark of bar 301 lies in the future
  assert.equal(g.ruf(vorschlag, null).strom, 3);
});

test('F1 a stream without an instrument is never called, the same stream with one is', () => {
  const { uhr, g, schreib, stumm } = buch({ ohneInstrument: [5] });
  schreib(5); g.rolle(5, 'lead');
  uhr.takt = 301;
  assert.equal(g.ruf(vorschlag, null), null, 'stream 5 cannot sound: quiet');
  assert.equal(g.stand(vorschlag).stand[0].gewissen >= SEHR_UEBERFAELLIG, true, 'the counter itself is unchanged');
  stumm.delete(5);
  assert.equal(g.ruf(vorschlag, null).strom, 5, 'with an instrument it is called, and the quiet call used up nothing');
});
