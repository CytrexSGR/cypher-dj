// Wave 22 E5 (K1, T1): the core refuses a playback (receipt 6 format) and nothing said so. Wherever the page server learns that the core did not load
// a revision, proj_aendern (hinweise), proj_lage (kern.nicht_geladen) and proj_transport start (cypher: refused) say so; a sample file that is gone
// from the graph folder is named as the likely cause (the core's own reason text is only in its journal).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pruefKontext, sitzung } from './support/proj_context.mjs';
import { ursachenVon, ladeAblehnungText, geltendeAblehnung } from '../areas/proj/core_laedt_nicht.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';

const fehlerVon = async (p) => { try { await p; } catch (e) { return e; } return null; };
const bk = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });

test('ursachenVon names the tracks and inserts whose graph lacks a sample file; text names the revision, receipt and cause', () => {
  const p = fuehreListeAus(neuesProjekt('U'), [{ befehl: 'spur_neu', art: 'instrument', geraet: bk('fx-texture'), name: 'Bed' },
    { befehl: 'spur_neu', art: 'instrument', geraet: bk('plain') }], { graphArt: () => 'instrument' }).projekt;
  const fehlt = (g) => (g === 'fx-texture' ? ['feder-ir.f32'] : []);
  const u = ursachenVon(p, fehlt);
  assert.deepEqual(u, [{ spur_id: 's1', spur: 'Bed', graph: 'fx-texture', datei: 'feder-ir.f32' }]);
  assert.deepEqual(ursachenVon(p, () => []), [], 'negative control: nothing missing, nothing named');
  const t = ladeAblehnungText({ nr: 12, status: 6, grund: 'format', ursachen: u });
  assert.match(t, /revision 12/); assert.match(t, /receipt 6 format/); assert.match(t, /s1/); assert.match(t, /fx-texture/); assert.match(t, /feder-ir\.f32/);
  assert.match(ladeAblehnungText({ nr: 3, status: 6, grund: 'format', ursachen: [] }), /journal/);
});

test('a refused load: proj_aendern answers a hint with the revision, proj_lage says kern.nicht_geladen, a later good load clears it', async (t) => {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('F', 'andreas');
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument' }] }, 'andreas');
  assert.equal(s.aktuell('noten_zahl').j.kern.nicht_geladen, undefined, 'negative control: a good load says nothing');
  k.regel = (adresse) => (adresse === '/k/arr/laden' ? { status: 6, grund: 'format' } : { status: 3, grund: '' });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 4,
    noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }] }, 'andreas');
  assert.equal(r.code, 200);
  const h = r.j.hinweise.find((x) => x.hinweis === 'kern_laedt_nicht');
  assert.ok(h, JSON.stringify(r.j.hinweise));
  assert.equal(h.rev_nicht_geladen, r.j.projekt.wiedergabe_rev);
  assert.equal(h.status, 6); assert.equal(h.kern_grund, 'format'); assert.match(h.text, /did not load revision/);
  const l = s.aktuell('noten_zahl').j.kern.nicht_geladen;
  assert.equal(l.rev_nicht_geladen, r.j.projekt.wiedergabe_rev); assert.equal(l.kern_grund, 'format');
  // a change that does not touch the playback inherits the warning
  const m = await s.aendern({ rev: 2, label: 'Fader', befehle: [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -3 }] }, 'andreas');
  assert.ok(m.j.hinweise?.some((x) => x.hinweis === 'kern_laedt_nicht'), 'the fault is inherited and named again');
  k.regel = () => ({ status: 3, grund: '' });
  const g = await s.aendern({ rev: 3, label: 'Clip2', befehle: [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 8, laenge_beats: 4,
    noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }] }, 'andreas');
  assert.ok(!g.j.hinweise?.some((x) => x.hinweis === 'kern_laedt_nicht'));
  assert.equal(s.aktuell('noten_zahl').j.kern.nicht_geladen, undefined);
});

test('proj_transport start: Cypher is refused with wiedergabe_nicht_geladen and nothing is sent to the core; the page start goes on and carries the warning', async (t) => {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('T', 'andreas');
  k.regel = (adresse) => (adresse === '/k/arr/laden' ? { status: 6, grund: 'format' } : { status: 3, grund: '' });
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument' }] }, 'andreas');
  k.leere();
  const e = await fehlerVon(s.transport({ aktion: 'start' }, 'cypher'));
  assert.deepEqual([e.code, e.fehler], [409, 'wiedergabe_nicht_geladen']);
  assert.match(e.extra.text, /did not load revision/);
  assert.equal(k.an('/k/arr/start').length, 0, 'nothing started');
  const a = await s.transport({ aktion: 'start' }, 'andreas');
  assert.equal(a.code, 200); assert.equal(a.j.nicht_geladen.kern_grund, 'format');
});

test('a sample file that vanished from the graph folder is named as the likely cause in the hint', async (t) => {
  const ordner = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'kernlaedt-'));
  fs.mkdirSync(path.join(ordner, 'samples'));
  fs.writeFileSync(path.join(ordner, 'ir-inst.json'), JSON.stringify({ format: 'x', name: 'ir-inst', knoten: [{ id: 'n', art: 'note' }, { id: 'f', art: 'faltung', datei: 'feder-ir.f32' }, { id: 'o', art: 'ausgang' }], kanten: [] }));
  fs.writeFileSync(path.join(ordner, 'samples', 'feder-ir.f32'), 'x');
  const alt = process.env.CYPHERDJ_BK_ORDNER; process.env.CYPHERDJ_BK_ORDNER = ordner;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('S', 'andreas');
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument', geraet: bk('ir-inst') }] }, 'andreas');
  fs.rmSync(path.join(ordner, 'samples', 'feder-ir.f32'));
  k.regel = (adresse) => (adresse === '/k/arr/laden' ? { status: 6, grund: 'format' } : { status: 3, grund: '' });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 4,
    noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] }] }, 'andreas');
  const h = r.j.hinweise.find((x) => x.hinweis === 'kern_laedt_nicht');
  assert.deepEqual(h.ursachen, [{ spur_id: 's1', spur: 'Cypher Modular', graph: 'ir-inst', datei: 'feder-ir.f32' }].map((x) => ({ ...x, spur: h.ursachen[0].spur })));
  assert.match(h.text, /ir-inst/); assert.match(h.text, /feder-ir\.f32/);
});

test('geltendeAblehnung: stale after the core reports that revision loaded, after a project change; named receipt reasons do not claim the journal', () => {
  const a = { nr: 5, slug: 'p1', status: 6, grund: 'format', ursachen: [] };
  assert.equal(geltendeAblehnung(a, 'p1', 5, 4), a, 'still refused: the core plays an older revision');
  assert.equal(geltendeAblehnung(a, 'p1', 5, null), a, 'no report yet');
  assert.equal(geltendeAblehnung(a, 'p1', 5, 5), null, 'the core loaded it since (restart, corrected file)');
  assert.equal(geltendeAblehnung(a, 'p2', 5, 4), null, 'another project with a colliding revision number');
  assert.equal(geltendeAblehnung(a, 'p1', 6, 4), null, 'the project moved on');
  assert.equal(geltendeAblehnung(null, 'p1', 5, 4), null);
  for (const grund of ['ki_gestoppt', 'datei_fehlt', 'ausserhalb_bereich']) assert.doesNotMatch(ladeAblehnungText({ nr: 5, status: 6, grund, ursachen: [] }), /journal/, grund);
});
