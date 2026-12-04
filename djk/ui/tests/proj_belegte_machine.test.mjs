// Machine offline render task 3: a machine track of a module counts as playing in per-track renders (belegteSpuren).
import test from 'node:test';
import assert from 'node:assert/strict';
import { belegteSpuren } from '../areas/proj/output_controls.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';

const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const noten = () => Array.from({ length: 4 }, (_, i) => ({ beat: i, laenge: 0.5, ton: 36, vel: 100 }));
const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: noten() });
const maschinenSpuren = (p) => p.spuren.filter((s) => s.mzellen);

function modul() {
  let p = neuesProjekt('m');
  p.werkbank = { schema: 1 };
  p = lauf(p, { befehl: 'maschine_neu', platz: 1, typ: 'rb338' });
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: maschinenSpuren(p)[0].id, slot: 1, zelle: Z() });
  p = lauf(p, { befehl: 'spur_neu', art: 'instrument', name: 'Pad', geraet: { art: 'intern', name: 'bk', graph: 'juno-pad', parameter: {} } });
  const pad = p.spuren.find((s) => !s.mzellen);
  return lauf(p, { befehl: 'clip_neu', spur_id: pad.id, art: 'midi', start_beat: 0, laenge_beats: 8, noten: noten() });
}

test('a module: the filled machine track and the clip track count, the empty machine track does not', () => {
  const p = modul();
  const m = maschinenSpuren(p);
  assert.ok(m.length >= 2, 'rb338 has several tracks');
  const ids = belegteSpuren(p, 0, 8).map((s) => s.id);
  assert.ok(ids.includes(m[0].id));
  for (const s of m.slice(1)) assert.equal(ids.includes(s.id), false, `${s.name} is empty`);
  assert.ok(ids.includes(p.spuren.find((s) => !s.mzellen).id));
  assert.deepEqual(belegteSpuren(p, 100, 108).map((s) => s.id).filter((i) => i === m[0].id), [m[0].id], 'range does not matter');
});

test('a project without a machine gives the list of clip tracks only', () => {
  const p = modul();
  const ohne = { ...p, gruppen: [], spuren: p.spuren.filter((s) => !s.mzellen) };
  assert.deepEqual(belegteSpuren(ohne, 0, 8).map((s) => s.name), ['Pad']);
  const prod = { ...p }; delete prod.werkbank;
  assert.equal(belegteSpuren(prod, 0, 8).some((s) => s.mzellen), false, 'not a module: machine track does not count');
});

test('the check follows the pattern the machine runs, not only slot 1 (R5)', () => {
  let p = modul();
  const [a, b] = maschinenSpuren(p);
  p = lauf(p, { befehl: 'maschine_zelle_setzen', spur_id: b.id, slot: 3, zelle: Z() });
  const ids = (l) => belegteSpuren(p, 0, 8, l).map((s) => s.id);
  assert.ok(ids({ muster: 1 }).includes(a.id) && !ids({ muster: 1 }).includes(b.id));
  assert.ok(ids({ muster: 3 }).includes(b.id), 'slot 3 holds notes on the second track');
  assert.equal(ids({ muster: 3 }).includes(a.id), false, 'slot 3 is empty on the first track');
  assert.ok(ids({ kette: [1, 3] }).includes(a.id) && ids({ kette: [1, 3] }).includes(b.id), 'a chain counts every slot it runs');
});

test('the loudness loop keeps a machine track without clips (L3), and the hook is wired', async () => {
  const { readFileSync } = await import('node:fs');
  const { maschinenKlingt } = await import('../areas/proj/output_controls.ts');
  const p = modul(), m = maschinenSpuren(p);
  assert.equal(maschinenKlingt(p, m[0]), true);
  assert.equal(maschinenKlingt(p, m[1]), false);
  const q = (f) => readFileSync(new URL(`../areas/${f}`, import.meta.url), 'utf8');
  assert.match(q('proj/output.ts'), /maschinenKlingt\(p, s, lauf\) \? \{ ruhend: \[\], stumm: \[\], spielt: true \} : ruhendeClips/);
  assert.match(q('server/areas.ts'), /sitzung\.maschinenLauf = \(\) => maschine\.modulLauf\(\)/);
  assert.match(q('proj/area.ts'), /maschinenLauf: \(\) => s\.maschinenLauf\?\.\(\) \?\? null/);
});
