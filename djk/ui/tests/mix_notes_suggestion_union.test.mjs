// Mix round part 2, joint check of the two halves: every note proposal of project/notes_variants.ts is accepted by the union of
// project/mix_union.ts as a note variant (a muted copy of the track with the candidate's notes), and the place model plays that copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { baueUnion } from '../project/mix_union.ts';
import { notenVarianten, grooveVonDatei, NOTEN_ARTEN } from '../project/notes_variants.ts';
import { kopie } from './support/project.mjs';

const GERAET = { art: 'intern', name: 'bk', graph: 'fm-bass', parameter: {} };
const lauf = (p, b) => fuehreListeAus(kopie(p), b, { quelle: 'andreas' }).projekt;
const roh = (a, befehle) => {
  try { return { ok: true, p: lauf(a, befehle), befehle }; } catch (e) {
    if (!(e instanceof BefehlFehler)) throw e;
    return { ok: false, ablehnung: { grund: 'befehl_fehler', text: e.message, befehl_index: null } };
  }
};
const BAR1 = [57, 60, 64, 62], BAR2 = [60, 64, 67, 64];
const MELODIE = [...BAR1, ...BAR2, ...BAR1, ...BAR2].map((ton, i) => ({ beat: i, laenge: 0.5, ton, vel: 100 }));
const GROOVE = { schema: 1, bass: { noten: [
  { takt: 3, beat: 0, ton: 33, laenge: 0.75, versatz_ms: 0, vel: 120 },
  { takt: 3, beat: 0.75, ton: 33, laenge: 0.25, versatz_ms: 12, vel: 70 },
  { takt: 3, beat: 2, ton: 36, laenge: 1.5, versatz_ms: -6, vel: 100 }] } };

test('every note proposal is a note variant of the union, the place plays the copy and mutes the original', () => {
  const a = lauf(neuesProjekt('x'), [{ befehl: 'tonart_setzen', grundton: 9, skala: 'minor' },
    { befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 16, noten: MELODIE }]);
  const ks = notenVarianten(a, a.spuren[0], { arten: [...NOTEN_ARTEN], groove: grooveVonDatei(GROOVE, 'fake-ref') });
  assert.ok(ks.some((k) => k.art === 'referenz'), 'the reference move is among them');
  assert.ok(ks.length >= 3, `at least three proposals, got ${ks.map((k) => k.art)}`);
  for (const k of ks) {
    const r = baueUnion(a, [roh(a, k.befehle)], (b) => lauf(a, [...b]));
    assert.equal(r.ablehnungen[0], null, `${k.art}: ${JSON.stringify(r.ablehnungen[0])}`);
    assert.equal(r.varianten[0].length, 1, `${k.art}: one variant strip`);
    const { von, nach } = r.varianten[0][0];
    const platz = r.modelle[1];
    assert.equal(platz.spuren.find((s) => s.id === von).mute, true, `${k.art}: original muted in the place`);
    assert.equal(platz.spuren.find((s) => s.id === nach).mute, false, `${k.art}: copy sounds in the place`);
    assert.equal(r.modelle[0].spuren.find((s) => s.id === nach).mute, true, `${k.art}: copy muted in A`);
  }
});

test('a modulator of the track drives the variant copy too; with another device it is refused', () => {
  let a = lauf(neuesProjekt('m'), [{ befehl: 'spur_neu', art: 'instrument', name: 'Lead', geraet: GERAET },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', name: 'm', start_beat: 0, laenge_beats: 16, noten: MELODIE }]);
  a = { ...a, modulatoren: [{ art: 'lfo', form: 'sinus', id: 'm1', name: 'lfo', nr: 1, takt: 2, ziele: [{ strang_id: 's1', tiefe: 0.5, ziel: 'geraet.k1' }] }] };
  const k = notenVarianten(a, a.spuren[0], { arten: ['luft', 'oktave', 'legato'] })[0];
  const r = baueUnion(a, [roh(a, k.befehle)], (b) => lauf(a, [...b]));
  assert.equal(r.ablehnungen[0], null, JSON.stringify(r.ablehnungen[0]));
  const kopie = r.varianten[0][0].nach;
  assert.deepEqual(r.u.modulatoren[0].ziele.map((z) => z.strang_id), ['s1', kopie]);
  const tausch = [{ befehl: 'spur_aendern', spur_id: 's1', geraet: { ...GERAET, graph: 'acid-303' } }];
  const r2 = baueUnion(a, [roh(a, tausch)], (b) => lauf(a, [...b]));
  assert.equal(r2.ablehnungen[0]?.grund, 'nicht_vorhoerbar');
  assert.match(r2.ablehnungen[0].text, /modulator m1/);
});
