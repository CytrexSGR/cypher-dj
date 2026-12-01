// Arrangement comments: the project field `kommentare`, the commands kommentar_setzen / kommentar_erledigt / kommentar_loeschen, undo, old projects.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { neuesProjekt, pruefeFehler } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { Verlauf, aendere, rueckgaengig, wiederholen } from '../project/history.ts';
import { grundText } from '../http/reasons.ts';
import { KOMMENTAR_MAX, KOMMENTAR_TEXT_MAX, kommentarTextFehler, kommentareOffen } from '../public/production/kommentar.js';
import { kopie, tmpOrdner } from './support/project.mjs';

const lauf = (p, b, o) => fuehreListeAus(kopie(p), b, o);
const grund = (p, b) => { try { fuehreListeAus(kopie(p), [b]); return null; } catch (e) { return e.grund; } };
const setze = (beat, text) => ({ befehl: 'kommentar_setzen', beat, text });

test('kommentar_setzen creates comments: ids from the counter, sorted by beat, time and source filled in', () => {
  const p = neuesProjekt('x');
  assert.equal('kommentare' in p, false);
  const vor = Date.now();
  const a = lauf(p, [setze(32, 'bass too loud')]).projekt;
  assert.equal(a.kommentare.length, 1);
  const k = a.kommentare[0];
  assert.deepEqual([k.id, k.beat, k.text, k.quelle], ['k1', 32, 'bass too loud', 'andreas']);
  assert.ok(Date.parse(k.zeit) >= vor - 1000 && Date.parse(k.zeit) <= Date.now() + 1000);
  assert.equal('erledigt' in k, false);
  const b = lauf(a, [setze(8, 'intro?'), setze(32, 'again')], { quelle: 'cypher' }).projekt;
  assert.deepEqual(b.kommentare.map((x) => [x.id, x.beat, x.quelle]), [['k2', 8, 'cypher'], ['k1', 32, 'andreas'], ['k3', 32, 'cypher']]);
  assert.equal(b.naechste_id.kommentar, 4);
  assert.equal(pruefeFehler(b), null);
});

test('kommentar_erledigt closes and reopens; kommentar_loeschen removes, the last one removes the field, ids are never reused', () => {
  const a = lauf(neuesProjekt('x'), [setze(8, 'a'), setze(16, 'b')]).projekt;
  const e = lauf(a, [{ befehl: 'kommentar_erledigt', id: 'k1' }]).projekt;
  assert.equal(e.kommentare[0].erledigt, true);
  assert.equal(kommentareOffen(e.kommentare), 1);
  const w = lauf(e, [{ befehl: 'kommentar_erledigt', id: 'k1', erledigt: false }]).projekt;
  assert.equal('erledigt' in w.kommentare[0], false);
  const d = lauf(w, [{ befehl: 'kommentar_loeschen', id: 'k2' }]).projekt;
  assert.deepEqual(d.kommentare.map((x) => x.id), ['k1']);
  const n = lauf(d, [setze(40, 'c')]).projekt;
  assert.deepEqual(n.kommentare.map((x) => x.id), ['k1', 'k3']);
  const leer = lauf(lauf(neuesProjekt('x'), [setze(1, 'z')]).projekt, [{ befehl: 'kommentar_loeschen', id: 'k1' }]).projekt;
  assert.equal('kommentare' in leer, false);
  assert.equal(pruefeFehler(leer), null);
});

test('refusals: unknown id, bad text, bad beat, unknown argument, live container, the 257th comment', () => {
  const a = lauf(neuesProjekt('x'), [setze(8, 'a')]).projekt;
  assert.equal(grund(a, { befehl: 'kommentar_erledigt', id: 'k9' }), 'kommentar_unbekannt');
  assert.equal(grund(a, { befehl: 'kommentar_loeschen', id: 'k9' }), 'kommentar_unbekannt');
  assert.equal(grund(a, setze(8, '')), 'argument_ungueltig');
  assert.equal(grund(a, setze(8, 'x'.repeat(KOMMENTAR_TEXT_MAX + 1))), 'argument_ungueltig');
  assert.equal(grund(a, setze(8, 'two\nlines')), 'argument_ungueltig');
  assert.equal(grund(a, setze(-1, 'x')), 'argument_ungueltig');
  assert.equal(grund(a, { ...setze(1, 'x'), farbe: 1 }), 'argument_unbekannt');
  assert.equal(kommentarTextFehler('x'.repeat(KOMMENTAR_TEXT_MAX)), null);
  const voll = kopie(a);
  voll.kommentare = Array.from({ length: KOMMENTAR_MAX }, (_, i) => ({ id: `k${i + 1}`, beat: 0, text: 't', zeit: '2026-12-01T00:00:00.000Z', quelle: 'andreas' }));
  assert.equal(pruefeFehler(voll), null);
  assert.equal(grund(voll, setze(1, 'one too many')), 'kommentar_zu_viele');
  for (const g of ['kommentar_unbekannt', 'kommentar_zu_viele']) assert.ok(grundText(g), g);
});

test('the model check names a malformed field', () => {
  const ok = { id: 'k1', beat: 4, text: 't', zeit: '2026-12-01T00:00:00.000Z', quelle: 'andreas' };
  const mit = (k) => { const p = kopie(neuesProjekt('x')); p.kommentare = k; return pruefeFehler(p); };
  assert.equal(mit([ok]), null);
  assert.match(mit([]), /kommentare/);
  assert.match(mit([{ ...ok, quelle: 'x' }]), /quelle/);
  assert.match(mit([{ ...ok, zeit: 'gestern' }]), /zeit/);
  assert.match(mit([{ ...ok, erledigt: false }]), /erledigt/);
  assert.match(mit([{ ...ok, extra: 1 }]), /unknown field/);
  assert.match(mit([ok, { ...ok, id: 'k2', beat: 2 }]), /ascending/);
  assert.match(mit([ok, { ...ok }]), /twice/);
});

test('each comment command is one undo step, redo brings it back', (t) => {
  const v = new Verlauf(path.join(tmpOrdner(t), 'undo.jsonl'), { zeitgeber: false });
  const p = neuesProjekt('x');
  const a = aendere(v, p, [setze(8, 'a')], { quelle: 'andreas', label: 'Add comment' });
  const b = aendere(v, a.projekt, [{ befehl: 'kommentar_erledigt', id: 'k1' }], { quelle: 'cypher', label: 'Comment done' });
  assert.equal(b.projekt.kommentare[0].erledigt, true);
  const u1 = rueckgaengig(v, b.projekt, { quelle: 'andreas' }).projekt;
  assert.equal('erledigt' in u1.kommentare[0], false);
  const u2 = rueckgaengig(v, u1, { quelle: 'andreas' }).projekt;
  assert.equal('kommentare' in u2, false);
  const r = wiederholen(v, u2, { quelle: 'andreas' }).projekt;
  assert.deepEqual(r.kommentare, a.projekt.kommentare);
});

test('an old project without the field loads and saves byte-identical', () => {
  const p = neuesProjekt('x');
  assert.equal(JSON.stringify(p).includes('kommentar'), false);
  assert.equal(pruefeFehler(kopie(p)), null);
  const a = lauf(p, [{ befehl: 'tempo_setzen', bpm: 124 }]).projekt;
  assert.equal(JSON.stringify(a).includes('kommentar'), false);
});
