// TAKT voice S1 T3: the derived graph tk-<cut id> per library sample (pure copy, atomic write, category sampler),
// and the deploy sweep that rewrites old tk-* graphs.
// taktGraph works on a small stand-in base; the sweep and schreibeTakt read the repo's real light graph (the base is always the repo's, never the folder's).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listeGraphen } from '../graphs.ts';
import { SchnittFehler } from '../sampler/schnitt.ts';
import { pfadeVon } from '../devices_parameter.ts';
import { main as erneuernMain } from '../tool/bar_erneuern.ts';
import { TAKT_BASIS, erneuereTaktGraphen, schreibeTakt, taktGraph, taktName, taktPanel } from '../sampler/bar.ts';

// sha256 of paneele/takt-stimme.json: the light voice keeps the knobs, so the panel does not change
// 2026-12-19 (ADR 046): the panel carries the optional element description fields now; the sha before was 8964fa0a842d7f51962cd3093c58d448f0b9138b890e567f58a42936ac51adef
// 2026-12-19 ADR 047: the panel gained the section field 'schema', the control field 'note' and the Slice stages (was abd1de96…).
const PANEL_SHA = '8069c69181326823d1609ed5542e2a1bd95604f05ae8fc7ab8d9592ede98d67f';
const wurzeln = [];
function neueDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'takt-t3-'));
  wurzeln.push(root);
  const d = { root, ordner: path.join(root, 'sampler'), bk: path.join(root, 'bk') };
  fs.mkdirSync(d.ordner);
  fs.mkdirSync(path.join(d.bk, 'samples'), { recursive: true });
  fs.mkdirSync(path.join(d.bk, 'panels'));
  return d;
}
after(() => { for (const r of wurzeln) fs.rmSync(r, { recursive: true, force: true }); });

const regler = (nr) => ({ id: `k${nr}`, art: 'regler', nr, min: 0, max: 2, log: 0, vorgabe: 0.5 });
const BASIS = () => ({
  format: 'baukasten/2', name: TAKT_BASIS, stimmen: 1,
  knoten: [
    { id: 'note', art: 'note' }, regler(1), regler(2),
    { id: 'takt', art: 'takt', datei: 'amiga-rauschen.f32', grund: 261.6256, grenzen: [0, 1024, 2048, 3072, 4096], pegel: 0.8 },
    { id: 'aus', art: 'ausgang' },
  ],
  kanten: [{ von: 'note.hz', nach: 'takt.hz' }, { von: 'takt.l', nach: 'aus.l' }, { von: 'takt.r', nach: 'aus.r' }],
});
/** The old derived graph shape: five sampler nodes, `s_slice` carries the slice table. */
const ALT = (id, extra = {}) => {
  const sam = (n, e = {}) => ({ id: n, art: 'sampler', datei: `smp-${id}.f32`, grund: 261.6256, ...e });
  return { format: 'baukasten/2', name: `tk-${id}`, stimmen: 1,
    knoten: [{ id: 'note', art: 'note' }, sam('s_one'), sam('s_grid'), sam('s_fwd'), sam('s_rev'),
      sam('s_slice', { noten_wahl: 1, grenzen: [0, 25, 50, 75, 100] }), regler(1), { id: 'aus', art: 'ausgang' }],
    kanten: [{ von: 'note.hz', nach: 's_slice.hz' }], ...extra };
};
const PANEL = () => ({ format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: TAKT_BASIS }, title: 'TAKT voice', akzent: 'rot', sections: [{ id: 'src', title: 'SRC', controls: [] }] });
const schnitt = (id, o = {}) => ({ schema: 1, id, name: `Cut ${id}`, quelle: { art: 'loop', ref: 'x' }, bpm: 128, beats: 4, frames: 100, methode: 'raster', grenzen: [0, 25, 50, 75, 100],
  guete: Array.from({ length: 4 }, () => ({ staerke: null, raster_abstand_beats: 0 })), erstellt: '2026-12-03T10:00:00Z', ...o });
const liesJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

test('taktGraph renames, sets datei and grenzen on the takt node and leaves the rest alone', () => {
  const basis = BASIS(), kopie = JSON.stringify(basis);
  const g = taktGraph(basis, schnitt('ab12'));
  assert.equal(JSON.stringify(basis), kopie, 'the base is not touched');
  assert.equal(g.name, 'tk-ab12');
  assert.equal(taktName('ab12'), 'tk-ab12');
  const t = g.knoten.find((k) => k.art === 'takt');
  assert.equal(t.datei, 'smp-ab12.f32');
  assert.deepEqual(t.grenzen, [0, 25, 50, 75, 100]);
  assert.equal(t.pegel, 0.8);
  const rest = (x) => x.knoten.filter((k) => k.art !== 'takt');
  assert.deepEqual(rest(g), rest(basis));
  assert.deepEqual(g.kanten, basis.kanten);
  // a one-slice cut keeps [0, frames]
  assert.deepEqual(taktGraph(basis, schnitt('ein1', { grenzen: [0, 100] })).knoten.find((k) => k.art === 'takt').grenzen, [0, 100]);
});

test('taktPanel: graph and title (40 characters at most)', () => {
  const p = taktPanel(PANEL(), schnitt('ab12', { name: 'Kick' }));
  assert.deepEqual([p.geraet, p.title, p.akzent], [{ art: 'bk', graph: 'tk-ab12' }, 'TAKT · Kick', 'rot']);
  const lang = taktPanel(PANEL(), schnitt('ab12', { name: 'x'.repeat(80) }));
  assert.ok(lang.title.length <= 40 && lang.title.endsWith('…') && lang.title.startsWith('TAKT · '));
});

test('refusals: over 30 s, and a base without a takt node', () => {
  assert.throws(() => taktGraph(BASIS(), schnitt('lang', { frames: 1_440_001 })), (e) => e instanceof SchnittFehler && e.code === 422 && e.grund === 'format_falsch');
  assert.doesNotThrow(() => taktGraph(BASIS(), schnitt('lang', { frames: 1_440_000 })));
  const keiner = BASIS(); keiner.knoten = keiner.knoten.filter((k) => k.art !== 'takt');
  assert.throws(() => taktGraph(keiner, schnitt('ab12')), (e) => e instanceof SchnittFehler && e.code === 422 && e.grund === 'format_falsch');
  assert.throws(() => taktGraph(ALT('ab12'), schnitt('ab12')), (e) => e instanceof SchnittFehler && e.grund === 'format_falsch',
    'the old five-sampler shape is no base');
});

test('schreibeTakt writes graph and panel once, a second call changes nothing, missing audio is quelle_unbekannt', () => {
  const d = neueDirs();
  fs.writeFileSync(path.join(d.bk, `${TAKT_BASIS}.json`), JSON.stringify(ALT('alt')));   // an old copy in the folder: the base is the repo's
  fs.writeFileSync(path.join(d.bk, 'panels', `${TAKT_BASIS}.json`), JSON.stringify(PANEL()));
  const s = schnitt('ab12');
  assert.throws(() => schreibeTakt(s, { bk: d.bk }), (e) => e instanceof SchnittFehler && e.code === 404 && e.grund === 'quelle_unbekannt');
  assert.equal(fs.existsSync(path.join(d.bk, 'tk-ab12.json')), false);
  fs.writeFileSync(path.join(d.bk, 'samples', 'smp-ab12.f32'), Buffer.alloc(800));
  assert.deepEqual(schreibeTakt(s, { bk: d.bk }), { graph: 'tk-ab12' });
  const gf = path.join(d.bk, 'tk-ab12.json'), pf = path.join(d.bk, 'panels', 'tk-ab12.json');
  assert.equal(liesJson(gf).name, 'tk-ab12');
  assert.equal(liesJson(gf).knoten.filter((k) => k.art === 'takt').length, 1, 'built from the repo base, not from the old copy in the folder');
  assert.equal(liesJson(pf).geraet.graph, 'tk-ab12');
  assert.deepEqual(fs.readdirSync(d.bk).filter((f) => f.endsWith('.tmp')), []);
  const t0 = [gf, pf].map((f) => fs.statSync(f).mtimeMs);
  fs.utimesSync(gf, 1, 1); fs.utimesSync(pf, 1, 1);
  schreibeTakt(s, { bk: d.bk });
  assert.deepEqual([gf, pf].map((f) => fs.statSync(f).mtimeMs), [1000, 1000], 'content unchanged: not rewritten');
  assert.ok(t0.every((t) => t > 1000));
});

test('listeGraphen files tk-<id> under sampler with the cut name', () => {
  const d = neueDirs();
  const s = schnitt('ab12', { name: 'Snare' });
  fs.mkdirSync(path.join(d.ordner, 'ab12'));
  fs.writeFileSync(path.join(d.ordner, 'ab12', 'schnitt.json'), JSON.stringify(s));
  fs.writeFileSync(path.join(d.bk, 'samples', 'smp-ab12.f32'), Buffer.alloc(800));
  fs.writeFileSync(path.join(d.bk, 'panels', `${TAKT_BASIS}.json`), JSON.stringify(PANEL()));
  schreibeTakt(s, { bk: d.bk });
  fs.writeFileSync(path.join(d.bk, 'tk-zz99.json'), JSON.stringify(taktGraph(BASIS(), schnitt('zz99'))));   // no cut file
  const l = listeGraphen(d.bk, { ordner: d.ordner, bk: d.bk }).graphen;
  const e = l.find((g) => g.name === 'tk-ab12');
  assert.deepEqual([e.kategorie, e.prinzip, e.text], ['sampler', 'sampler', 'TAKT voice · Snare']);
  const z = l.find((g) => g.name === 'tk-zz99');
  assert.deepEqual([z.kategorie, z.text], ['sampler', 'TAKT voice']);
});

// ---- the deploy sweep -------------------------------------------------------------------------------------------------------
const tmps = (d) => [d, path.join(d, 'panels'), path.join(d, 'samples')].flatMap((x) => fs.readdirSync(x).filter((f) => f.endsWith('.tmp')));
function mitAlten(d, ids = ['ab12']) {
  for (const id of ids) {
    fs.writeFileSync(path.join(d.bk, `tk-${id}.json`), JSON.stringify(ALT(id)));
    fs.writeFileSync(path.join(d.bk, 'samples', `smp-${id}.f32`), Buffer.alloc(800));
  }
}

test('erneuereTaktGraphen rewrites an old tk graph onto the light base and keeps name, datei, grenzen, the knob nodes and extra top-level fields', () => {
  const d = neueDirs();
  const alt = ALT('ab12', { stimmen: 2, eigen: 'x' });
  fs.writeFileSync(path.join(d.bk, 'tk-ab12.json'), JSON.stringify(alt));
  fs.writeFileSync(path.join(d.bk, 'samples', 'smp-ab12.f32'), Buffer.alloc(800));
  const basis = liesJson(path.join(pfadeVon().beispiele, 'takt-stimme.json'));
  const r = erneuereTaktGraphen({ bk: d.bk });
  assert.deepEqual(r, { erneuert: ['tk-ab12'], uebersprungen: [] });
  const g = liesJson(path.join(d.bk, 'tk-ab12.json'));
  assert.equal(g.name, 'tk-ab12');
  assert.equal(g.stimmen, 2);
  assert.equal(g.eigen, 'x');
  const t = g.knoten.filter((k) => k.art === 'takt');
  assert.equal(t.length, 1);
  assert.equal(g.knoten.filter((k) => k.art === 'sampler').length, 0);
  assert.equal(t[0].datei, 'smp-ab12.f32');
  assert.deepEqual(t[0].grenzen, [0, 25, 50, 75, 100]);
  const knopf = (x) => x.knoten.filter((k) => k.art === 'regler');
  assert.equal(knopf(g).length, 45);
  assert.equal(JSON.stringify(knopf(g)), JSON.stringify(knopf(basis)), 'the 45 knob nodes as in the base (JSON text: -0 reads as 0)');
  assert.deepEqual(g.kanten, basis.kanten);
  assert.deepEqual(tmps(d.bk), []);
});

test('erneuereTaktGraphen is idempotent: the second run changes nothing and reports the graph as already swept', () => {
  const d = neueDirs();
  mitAlten(d);
  erneuereTaktGraphen({ bk: d.bk });
  const f = path.join(d.bk, 'tk-ab12.json');
  const text = fs.readFileSync(f, 'utf8');
  fs.utimesSync(f, 1, 1);
  const r = erneuereTaktGraphen({ bk: d.bk });
  assert.deepEqual(r.erneuert, []);
  assert.deepEqual(r.uebersprungen.map((u) => u.graph), ['tk-ab12']);
  assert.equal(fs.readFileSync(f, 'utf8'), text);
  assert.equal(fs.statSync(f).mtimeMs, 1000, 'not rewritten');
});

test('erneuereTaktGraphen skips unparsable JSON, a missing sample file and a graph without s_slice (reason each), untouched', () => {
  const d = neueDirs();
  mitAlten(d, ['gut']);
  fs.writeFileSync(path.join(d.bk, 'tk-kaputt.json'), '{"format": "baukasten/2", ');
  fs.writeFileSync(path.join(d.bk, 'tk-leer.json'), JSON.stringify(ALT('leer')));   // its sample file is missing
  const ohne = ALT('ohne'); ohne.knoten = ohne.knoten.filter((k) => k.id !== 's_slice');
  fs.writeFileSync(path.join(d.bk, 'tk-ohne.json'), JSON.stringify(ohne));
  fs.writeFileSync(path.join(d.bk, 'samples', 'smp-ohne.f32'), Buffer.alloc(800));
  const vorher = Object.fromEntries(['kaputt', 'leer', 'ohne'].map((i) => [i, fs.readFileSync(path.join(d.bk, `tk-${i}.json`), 'utf8')]));
  const r = erneuereTaktGraphen({ bk: d.bk });
  assert.deepEqual(r.erneuert, ['tk-gut']);
  assert.deepEqual(r.uebersprungen.map((u) => u.graph).sort(), ['tk-kaputt', 'tk-leer', 'tk-ohne']);
  for (const u of r.uebersprungen) assert.ok(typeof u.grund === 'string' && u.grund.length > 0, u.graph);
  assert.match(r.uebersprungen.find((u) => u.graph === 'tk-leer').grund, /smp-leer\.f32/);
  for (const i of Object.keys(vorher)) assert.equal(fs.readFileSync(path.join(d.bk, `tk-${i}.json`), 'utf8'), vorher[i], `tk-${i} untouched`);
  assert.deepEqual(tmps(d.bk), []);
});

test('erneuereTaktGraphen replaces an old takt-stimme.json in the folder by the light base and never reads it as the base', () => {
  const d = neueDirs();
  fs.writeFileSync(path.join(d.bk, `${TAKT_BASIS}.json`), JSON.stringify(ALT('alt')));
  mitAlten(d);
  const r = erneuereTaktGraphen({ bk: d.bk });
  assert.deepEqual(r.erneuert, [TAKT_BASIS, 'tk-ab12']);
  const repo = fs.readFileSync(path.join(pfadeVon().beispiele, 'takt-stimme.json'), 'utf8');
  assert.equal(fs.readFileSync(path.join(d.bk, `${TAKT_BASIS}.json`), 'utf8'), repo);
  assert.equal(liesJson(path.join(d.bk, 'tk-ab12.json')).knoten.filter((k) => k.art === 'takt').length, 1);
  assert.deepEqual(erneuereTaktGraphen({ bk: d.bk }).erneuert, []);
  assert.deepEqual(tmps(d.bk), []);
});

test('the panel paneele/takt-stimme.json is byte-identical to the committed one (sha256)', () => {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(pfadeVon().paneele, 'takt-stimme.json'))).digest('hex');
  assert.equal(sha, PANEL_SHA);
});

test('tool/takt_erneuern: --trocken reports and writes nothing, a real run rewrites, a bad argument exits 1', () => {
  const d = neueDirs();
  mitAlten(d);
  const f = path.join(d.bk, 'tk-ab12.json');
  const vorher = fs.readFileSync(f, 'utf8');
  const zeilen = [], fehl = [];
  assert.equal(erneuernMain(['--bk', d.bk, '--trocken'], (z) => zeilen.push(z), (z) => fehl.push(z)), 0);
  assert.match(zeilen[0], /would rewrite 1: tk-ab12/);
  assert.equal(fs.readFileSync(f, 'utf8'), vorher);
  assert.equal(erneuernMain(['--bk', d.bk], (z) => zeilen.push(z), (z) => fehl.push(z)), 0);
  assert.notEqual(fs.readFileSync(f, 'utf8'), vorher);
  assert.equal(erneuernMain(['--unsinn'], () => {}, (z) => fehl.push(z)), 1);
  assert.equal(fehl.length, 1);
});
