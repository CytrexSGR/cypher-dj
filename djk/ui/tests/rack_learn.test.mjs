// Drum rack W1-F: RackLernen, the page-server side of the MIDI learn of the pad knobs. A fake clock and fake hooks, no server, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RackLernen } from '../areas/rack/learn.ts';
import { RACK_KNOEPFE, rackLernziel, rackName } from '../areas/rack/lernziel.ts';
import { zielArt } from '../areas/learn/targets.ts';

function bau(o = {}) {
  let jetzt = 1000;
  const timer = [];
  const rufe = [], verworfen = [], log = [];
  const l = new RackLernen({
    noten: (strom) => (o.noten === undefined ? (strom === 1 ? [36, 38, 42] : null) : o.noten(strom)),
    // `verworfen`: the writes that leave no undo step of their own
    stelle: async (strom, note, k, ohneSchritt) => { rufe.push({ strom, note, ...k }); if (o.wirf) throw new Error('boom'); if (ohneSchritt) verworfen.push({ strom, note }); },
    log: (z) => log.push(z),
    uhr: { jetzt: () => jetzt, setzen: (f, ms) => { const t = { f, an: jetzt + ms }; timer.push(t); return t; }, loeschen: (t) => { const i = timer.indexOf(t); if (i >= 0) timer.splice(i, 1); } },
  });
  /** Advances the clock; the timers that fall due run in order. */
  const vor = async (ms) => {
    const ziel = jetzt + ms;
    for (;;) {
      const t = timer.filter((x) => x.an <= ziel).sort((a, b) => a.an - b.an)[0];
      if (!t) break;
      timer.splice(timer.indexOf(t), 1);
      jetzt = t.an;
      t.f();
    }
    jetzt = ziel;
    await l.leer();
  };
  return { l, rufe, verworfen, log, vor, timer };
}
const PITCH = 'strom/1/rack/halbton';

test('rackLernziel names the knobs of the rack and the pad selection, nothing else', () => {
  assert.deepEqual(rackLernziel('strom/1/rack/halbton'), { strom: 1, schluessel: 'halbton' });
  assert.deepEqual(rackLernziel('strom/3/rack/release_ms'), { strom: 3, schluessel: 'release_ms' });
  assert.deepEqual(rackLernziel('strom/2/rack/pad'), { strom: 2, schluessel: 'pad' });
  for (const p of ['strom/1/rack/halten', 'strom/1/rack/choke', 'strom/1/rack/ftype', 'strom/1/rack/zzz', 'strom/5/rack/halbton', 'strom/1/rack', 'strom/1/bk/1', 'strom/01/rack/halbton', 'rack/halbton', 42, null]) {
    assert.equal(rackLernziel(p), null, String(p));
  }
  // W2-E: the filter, drive, amp and pan knobs are targets too; W2-G: the two send knobs are targets as well (SENDS_AKTIV)
  assert.deepEqual([...RACK_KNOEPFE], ['halbton', 'start_ms', 'ende_ms', 'cutoff', 'resonance', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease', 'shape', 'crush', 'coarse',
    'attack_ms', 'decay', 'sustain', 'release_ms', 'gain', 'pan', 'room', 'delay']);
  assert.deepEqual(rackLernziel('strom/1/rack/cutoff'), { strom: 1, schluessel: 'cutoff' });
  assert.equal(rackName('strom/1/rack/cutoff'), 'Rack Cutoff');
});

test('a rack target is a knob target of the learn flow with a readable name', () => {
  assert.equal(zielArt(PITCH), 'regler');
  assert.equal(zielArt('strom/1/rack/pad'), 'regler');
  assert.equal(zielArt('strom/1/rack/nonsense'), null);
  assert.equal(rackName(PITCH), 'Rack Pitch');
  assert.equal(rackName('strom/2/rack/attack_ms'), 'Rack 2 Attack');
  assert.equal(rackName('strom/1/rack/pad'), 'Rack pad select');
  assert.equal(rackName('strom/1/bk/1'), null);
});

test('the first value of a knob acts at once on the lowest pad when none is selected', async () => {
  const { l, rufe, verworfen, vor } = bau();
  assert.equal(l.greife(PITCH, 0), true);
  await vor(0);
  assert.deepEqual(rufe, [{ strom: 1, note: 36, halbton: -48 }]);
  assert.equal(verworfen.length, 0, 'the first apply of a gesture keeps its undo step');
});

test('an unknown target, a missing kit or a value that is no number is refused and writes nothing', async () => {
  const { l, rufe, vor } = bau();
  assert.equal(l.greife('strom/1/rack/zzz', 5), false);
  assert.equal(l.greife('strom/2/rack/halbton', 5), false, 'stream 2 has no kit in this test');
  assert.equal(l.greife(PITCH, Number.NaN), false);
  await vor(1000);
  assert.equal(rufe.length, 0);
  const leer = bau({ noten: () => [] });
  assert.equal(leer.l.greife(PITCH, 5), false, 'a kit without a pad');
});

test('one gesture is one undo step: later values are throttled, the last one lands, every apply after the first drops its step', async () => {
  const { l, rufe, verworfen, vor } = bau();
  l.greife(PITCH, 10); await vor(0);
  await vor(50); l.greife(PITCH, 20);
  await vor(50); l.greife(PITCH, 30);
  assert.equal(rufe.length, 1, 'inside the throttle nothing else is written yet');
  await vor(300);
  assert.equal(rufe.length, 2, 'one trailing write');
  assert.equal(rufe[1].halbton, Math.round((-48 + 96 * 30 / 127) * 100) / 100, 'the latest value, not the middle one');
  assert.equal(verworfen.length, 1, 'the second write dropped its own undo step');
  await vor(2000);
  assert.equal(rufe.length, 2, 'nothing more after the rest');
});

test('after the rest a new gesture starts: its first apply keeps its undo step', async () => {
  const { l, rufe, verworfen, vor } = bau();
  l.greife(PITCH, 10); await vor(0);
  await vor(1000);
  l.greife(PITCH, 90); await vor(0);
  assert.equal(rufe.length, 2);
  assert.equal(verworfen.length, 0);
});

test('the same value again inside a gesture writes nothing', async () => {
  const { l, rufe, vor } = bau();
  l.greife(PITCH, 64); await vor(0);
  await vor(300); l.greife(PITCH, 64); await vor(300);
  assert.equal(rufe.length, 1);
});

test('the rest value of a knob removes the key (null)', async () => {
  const { l, rufe, vor } = bau();
  l.greife('strom/1/rack/attack_ms', 0); await vor(0);
  assert.equal(rufe[0].attack_ms, null);
});

test('the pad target walks the occupied pads, low to high; the selection then carries the knobs', async () => {
  const { l, rufe, vor } = bau();
  assert.equal(l.auswahl(1), null);
  assert.equal(l.greife('strom/1/rack/pad', 127), true);
  assert.equal(l.auswahl(1), 42);
  assert.equal(l.greife('strom/1/rack/pad', 0), true);
  assert.equal(l.auswahl(1), 36);
  l.greife('strom/1/rack/pad', 64);
  assert.equal(l.auswahl(1), 38);
  l.greife(PITCH, 127); await vor(0);
  assert.equal(rufe[0].note, 38);
  assert.equal(rufe[0].halbton, 48);
});

test('a knob after a pad pick is a new gesture even inside the rest time', async () => {
  const { l, rufe, verworfen, vor } = bau();
  l.greife(PITCH, 10); await vor(0);
  l.greife('strom/1/rack/pad', 127);
  l.greife(PITCH, 20); await vor(0);
  assert.deepEqual(rufe.map((r) => r.note), [36, 42]);
  assert.equal(verworfen.length, 0);
});

test('waehle takes a note of the kit only; a note the kit lost falls back to the lowest pad', async () => {
  let noten = [36, 38, 42];
  const { l, rufe, vor } = bau({ noten: () => noten });
  assert.equal(l.waehle(1, 38), true);
  assert.equal(l.waehle(1, 99), false);
  assert.equal(l.auswahl(1), 38);
  noten = [40, 41];
  assert.equal(l.auswahl(1), null, 'the stored pad is gone from the kit');
  l.greife(PITCH, 0); await vor(0);
  assert.equal(rufe[0].note, 40);
});

test('a pad hit while a learned knob moved in the last 1.5 s keeps the pad of the knob; later it moves the selection', async () => {
  const { l, rufe, vor } = bau();
  l.waehle(1, 38);
  l.greife(PITCH, 10); await vor(0);
  await vor(1400);
  assert.equal(l.schlage(1, 36), 38, 'the pad that is valid stays');
  assert.equal(l.auswahl(1), 38);
  l.greife(PITCH, 20); await vor(0);
  assert.deepEqual(rufe.map((r) => r.note), [38, 38]);
  await vor(1500);
  assert.equal(l.schlage(1, 36), 36, 'the knob rests: the hit selects');
  assert.equal(l.auswahl(1), 36);
  assert.equal(l.schlage(1, 99), null, 'a note the kit does not have');
});

test('a hit during a knob movement without any pick stays on the pad the knob moves, the lowest one; the pad knob counts as a movement; a click always selects', async () => {
  const { l } = bau();
  l.greife(PITCH, 10);
  assert.equal(l.schlage(1, 42), 36);
  l.greife('strom/1/rack/pad', 127);
  assert.equal(l.schlage(1, 36), 42, 'the pad picked by the pad knob stays');
  assert.equal(l.waehle(1, 38), true);
  assert.equal(l.auswahl(1), 38, 'a click of the player selects at once');
  await l.leer();
});

test('a refused write is logged and the next one still goes out', async () => {
  const { l, rufe, log, vor } = bau({ wirf: true });
  assert.equal(l.greife(PITCH, 5), true);
  await vor(0);
  assert.equal(rufe.length, 1);
  assert.ok(log.some((z) => z.typ === 'rack_lernen_fehler'));
  await vor(1000);
  l.greife(PITCH, 6); await vor(0);
  assert.equal(rufe.length, 2);
});
