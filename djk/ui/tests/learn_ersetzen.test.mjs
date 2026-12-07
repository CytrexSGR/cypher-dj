// Controller follow: LernSpeicher.ersetzeKnoepfe replaces the knob entries of one place in a single write through the uniqueness rule, and
// LernAblauf.ersetze reloads the kern once for each place whose file changed (same mechanism as setze).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LernSpeicher, LernFehler } from '../areas/learn/store.ts';
import { LernAblauf } from '../areas/learn/flow.ts';

const ordner = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-lernen-ers-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const datei = (d, platz) => path.join(d, platz === 1 ? 'lernen.json' : `lernen-${platz}.json`);
const ziele = (s, platz) => s.lies().zuordnungen.filter((z) => z.platz === platz).map((z) => z.pfad).sort();
const grund = (f) => { try { f(); } catch (e) { return e instanceof LernFehler ? `${e.grund}/${e.code}` : String(e); } return null; };

function platz2(s) {
  s.zuordne({ pfad: 'erz/5/bk/1', kanal: 16, nr: 13, platz: 2 });
  s.zuordne({ pfad: 'erz/5/bk/2', kanal: 16, nr: 14, platz: 2 });
  s.zuordne({ pfad: 'deck/1/fader', kanal: 16, nr: 20, platz: 2 });
  s.zuordne({ pfad: 'deck/1/pfl', kanal: 16, nr: 37, platz: 2, art: 'taste' });
}

test('ersetzeKnoepfe: every bk knob entry of the place goes, the new ones come, deck filters and buttons stay; one write, one .bak of the old file', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  const vorher = fs.readFileSync(datei(d, 2), 'utf8');
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'spur/3/bk/1', kanal: 16, nr: 13 }, { pfad: 'spur/3/bk/2', kanal: 16, nr: 14 }, { pfad: 'spur/3/bk/3', kanal: 16, nr: 15 }]);
  assert.deepEqual(r.plaetze, [2]);
  assert.deepEqual(r.gesetzt.map((z) => z.pfad), ['spur/3/bk/1', 'spur/3/bk/2', 'spur/3/bk/3']);
  assert.deepEqual(r.kollidiert, []);
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'spur/3/bk/1', 'spur/3/bk/2', 'spur/3/bk/3']);
  assert.equal(fs.readFileSync(`${datei(d, 2)}.bak`, 'utf8'), vorher, 'the .bak is the file before this one write');
  assert.equal(s.lies().zuordnungen.find((z) => z.pfad === 'deck/1/pfl').art, 'taste');
});

test('ersetzeKnoepfe: an entry of ANOTHER place on a new target goes (one target, one source over all places); that place is reported changed', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'spur/3/bk/2', kanal: 1, nr: 2, platz: 1 });
  s.zuordne({ pfad: 'deck/2/fader', kanal: 1, nr: 3, platz: 1 });
  platz2(s);
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'spur/3/bk/2', kanal: 16, nr: 13 }]);
  assert.deepEqual(r.plaetze, [1, 2]);
  assert.deepEqual(ziele(s, 1), ['deck/2/fader']);
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'spur/3/bk/2']);
});

test('ersetzeKnoepfe: a new entry whose control already drives something that stays (a deck filter) is not written and is reported kollidiert', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'erz/6/bk/1', kanal: 16, nr: 20 }, { pfad: 'erz/6/bk/2', kanal: 16, nr: 21 }]);
  assert.deepEqual(r.kollidiert.map((z) => z.pfad), ['erz/6/bk/1']);
  assert.deepEqual(r.gesetzt.map((z) => z.pfad), ['erz/6/bk/2']);
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'erz/6/bk/2']);
});

test('ersetzeKnoepfe: the same result again changes nothing: no place reported, no write, no .bak, no new file', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  const neu = [{ pfad: 'erz/5/bk/1', kanal: 16, nr: 13 }, { pfad: 'erz/5/bk/2', kanal: 16, nr: 14 }];
  assert.deepEqual(s.ersetzeKnoepfe(3, []).plaetze, [], 'an empty table that stays empty is not created');
  assert.equal(fs.existsSync(datei(d, 3)), false);
  assert.deepEqual(s.ersetzeKnoepfe(3, neu).plaetze, [3]);
  assert.deepEqual(s.ersetzeKnoepfe(3, neu).plaetze, []);
  assert.equal(fs.existsSync(`${datei(d, 3)}.bak`), false, 'only the first write existed: nothing to back up, and the second call wrote nothing');
});

test('ersetzeKnoepfe: an entry the server did not write (art relativ) survives, also on a bk target', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'erz/5/bk/1', kanal: 16, nr: 13, platz: 2 });
  const j = JSON.parse(fs.readFileSync(datei(d, 2), 'utf8'));
  j.eintraege.push({ nachricht: { typ: 'cc', kanal: 16, nr: 99 }, ziel: 'erz/5/bk/7', art: 'relativ' });
  fs.writeFileSync(datei(d, 2), JSON.stringify(j));
  s.ersetzeKnoepfe(2, [{ pfad: 'erz/6/bk/1', kanal: 16, nr: 13 }]);
  const e = JSON.parse(fs.readFileSync(datei(d, 2), 'utf8')).eintraege;
  assert.deepEqual(e.map((x) => x.ziel), ['erz/5/bk/7', 'erz/6/bk/1']);
});

test('ersetzeKnoepfe: a damaged file on any place refuses the whole change and is never overwritten', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  fs.writeFileSync(datei(d, 4), '{ broken');
  const vorher = fs.readFileSync(datei(d, 2), 'utf8');
  assert.equal(grund(() => s.ersetzeKnoepfe(2, [{ pfad: 'erz/6/bk/1', kanal: 16, nr: 40 }])), 'lernen_datei_kaputt/409');
  assert.equal(fs.readFileSync(datei(d, 4), 'utf8'), '{ broken');
  assert.equal(fs.readFileSync(datei(d, 2), 'utf8'), vorher);
});

test('ersetzeKnoepfe with alle: every learn entry of the place is replaced (a fest preset), foreign entries stay, other places lose only the doubled targets', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  s.zuordne({ pfad: 'deck/2/fader', kanal: 1, nr: 3, platz: 1 });
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'deck/2/fader', kanal: 16, nr: 13 }, { pfad: 'deck/2/pfl', kanal: 16, nr: 37, art: 'taste' }], 'alle');
  assert.deepEqual(r.plaetze, [1, 2]);
  assert.deepEqual(ziele(s, 2), ['deck/2/fader', 'deck/2/pfl']);
  assert.deepEqual(ziele(s, 1), []);
});

// ---- the flow ----

function ablauf(t, quittung = { status: 3, grund: '' }, mehr = true) {
  const d = ordner(t);
  const sendet = [], verteilt = [];
  let id = 100;
  const ctx = { sende: (a, f) => { sendet.push({ a, f }); return ++id; }, warteQuittung: async () => (typeof quittung === 'function' ? quittung() : quittung),
    quelle: () => 'andreas', kiGestoppt: () => false, verteile: (e) => verteilt.push(e), log: () => {} };
  const speicher = new LernSpeicher(d);
  const a = new LernAblauf(ctx, speicher, { zeit: { setzen: () => ({}), loeschen: () => {} } });
  if (mehr) a.ereignis('/zustand/ein', { verbunden: 0x200 });   // proof that the kern knows the places 2..8
  return { d, a, speicher, sendet, verteilt };
}
const mappings = (x) => x.sendet.filter((s) => s.a === '/k/mapping').map((s) => s.f.geraet);

test('ersetze: ONE kern reload for each place whose file changed, nothing for an unchanged table; the pages hear "ersetzt" once', async (t) => {
  const x = ablauf(t);
  x.speicher.zuordne({ pfad: 'spur/3/bk/2', kanal: 1, nr: 2, platz: 1 });
  const r = await x.a.ersetze(2, [{ pfad: 'spur/3/bk/2', kanal: 16, nr: 13 }, { pfad: 'spur/3/bk/3', kanal: 16, nr: 14 }]);
  assert.equal(r.stand, 'fertig');
  assert.deepEqual(mappings(x), ['lernen', 'lernen-2']);
  assert.deepEqual(x.verteilt.map((e) => e.f.stand), ['ersetzt']);
  const n = x.sendet.length;
  const wieder = await x.a.ersetze(2, [{ pfad: 'spur/3/bk/2', kanal: 16, nr: 13 }, { pfad: 'spur/3/bk/3', kanal: 16, nr: 14 }]);
  assert.equal(wieder.stand, 'fertig');
  assert.equal(x.sendet.length, n, 'no second reload');
  assert.equal(x.verteilt.length, 1, 'and no second event');
});

test('ersetze: the kern refuses the table: the files are put back, the answer is abgelehnt, and the old tables are reloaded', async (t) => {
  const x = ablauf(t, { status: 4, grund: 'ziel_unbekannt' });
  x.speicher.zuordne({ pfad: 'erz/5/bk/1', kanal: 16, nr: 13, platz: 2 });
  const vorher = fs.readFileSync(datei(x.d, 2), 'utf8');
  const r = await x.a.ersetze(2, [{ pfad: 'spur/3/bk/1', kanal: 16, nr: 13 }]);
  assert.deepEqual([r.stand, r.grund], ['abgelehnt', 'ziel_unbekannt']);
  assert.equal(fs.readFileSync(datei(x.d, 2), 'utf8'), vorher);
  assert.equal(x.verteilt.at(-1).f.stand, 'abgelehnt');
});

test('ersetze: a place 2..8 without proof that the kern knows it keeps the file and is not reloaded (the kern loads it at its next start)', async (t) => {
  const x = ablauf(t, { status: 3, grund: '' }, false);
  const r = await x.a.ersetze(3, [{ pfad: 'erz/5/bk/1', kanal: 16, nr: 13 }]);
  assert.equal(r.stand, 'fertig');
  assert.deepEqual(mappings(x), []);
  assert.deepEqual(ziele(x.speicher, 3), ['erz/5/bk/1']);
});

test('ersetze: a damaged learn file rejects with lernen_datei_kaputt (409) and the kern is not asked', async (t) => {
  const x = ablauf(t);
  fs.writeFileSync(datei(x.d, 1), '{ broken');
  await assert.rejects(() => x.a.ersetze(2, [{ pfad: 'erz/5/bk/1', kanal: 16, nr: 13 }]), (e) => e.grund === 'lernen_datei_kaputt' && e.code === 409);
  assert.deepEqual(mappings(x), []);
});

test('step entries: stufen is written with a taste entry on a knob row, read back, and replaced with the other knob entries of the place', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { LernSpeicher } = await import('../areas/learn/store.ts');
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-stufen-'));
  const s = new LernSpeicher(ordner);
  s.ersetzeKnoepfe(2, [{ pfad: 'spur/1/bk/14', kanal: 1, nr: 37, art: 'taste', stufen: 3 }, { pfad: 'spur/1/bk/1', kanal: 1, nr: 13 }]);
  const roh = JSON.parse(fs.readFileSync(s.pfad(2), 'utf8')).eintraege;
  assert.deepEqual(roh[0], { nachricht: { typ: 'cc', kanal: 1, nr: 37 }, ziel: 'spur/1/bk/14', art: 'taste', stufen: 3 });
  assert.equal(roh[1].stufen, undefined);
  assert.deepEqual(s.lies().zuordnungen.find((z) => z.nr === 37), { pfad: 'spur/1/bk/14', kanal: 1, nr: 37, platz: 2, art: 'taste', stufen: 3 });
  s.ersetzeKnoepfe(2, [{ pfad: 'spur/2/bk/1', kanal: 1, nr: 13 }]);
  assert.deepEqual(s.lies().zuordnungen.map((z) => z.pfad), ['spur/2/bk/1'], 'the step entry goes with the knob entries');
  fs.rmSync(ordner, { recursive: true, force: true });
});

test("ersetzeKnoepfe modus 'folgen': rack macro and bk entries of the place go, other targets and rack entries of other places stay", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  s.zuordne({ pfad: 'rack/1/m2', kanal: 16, nr: 40, platz: 2 });   // source of a new entry: the follow drives it, so it goes
  s.zuordne({ pfad: 'rack/1/m3', kanal: 16, nr: 31, platz: 3 });
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'rack/4/m1', kanal: 16, nr: 40 }, { pfad: 'spur/3/bk/1', kanal: 16, nr: 13 }], 'folgen');
  assert.deepEqual(r.plaetze, [2]);
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'rack/4/m1', 'spur/3/bk/1']);
  assert.deepEqual(ziele(s, 3), ['rack/1/m3']);
});

test("ersetzeKnoepfe modus 'folgen' without memory: a rack macro the user learned by hand on a control the follow does not drive stays", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  s.zuordne({ pfad: 'rack/1/m2', kanal: 16, nr: 30, platz: 2 });   // hand entry, CC 30 is not driven by the follow
  s.zuordne({ pfad: 'rack/1/m3', kanal: 16, nr: 40, platz: 2 });   // CC 40 is driven by the follow
  s.ersetzeKnoepfe(2, [{ pfad: 'rack/4/m1', kanal: 16, nr: 40 }], 'folgen');
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'erz/5/bk/1', 'erz/5/bk/2', 'rack/1/m2', 'rack/4/m1']);
});

test("ersetzeKnoepfe modus 'folgen': with only rack entries in neu a bk entry on another control stays and one on a group control goes", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);   // erz/5/bk/1 on CC 13, erz/5/bk/2 on CC 14
  s.zuordne({ pfad: 'rack/1/m1', kanal: 16, nr: 15, platz: 2 });   // CC 15 is a source of neu (any channel)
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'rack/2/m1', kanal: 0, nr: 14 }, { pfad: 'rack/2/m2', kanal: 0, nr: 15 }], 'folgen');
  assert.deepEqual(r.plaetze, [2]);
  assert.deepEqual(ziele(s, 2), ['deck/1/fader', 'deck/1/pfl', 'erz/5/bk/1', 'rack/2/m1', 'rack/2/m2']);
});

test("ersetzeKnoepfe modus 'folgen': a rack macro a place that does not follow learned stays on its target; modus 'bk' still takes a doubled bk target", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  platz2(s);
  s.zuordne({ pfad: 'rack/3/m1', kanal: 16, nr: 50, platz: 3 });
  const r = s.ersetzeKnoepfe(2, [{ pfad: 'rack/3/m1', kanal: 16, nr: 40 }], 'folgen');
  assert.deepEqual(r.plaetze, [2]);
  assert.deepEqual(ziele(s, 3), ['rack/3/m1']);
});

test("ersetzeKnoepfe modus 'folgen': an own insert stage entry goes, an insert entry of another place stays, modus 'bk' keeps an own insert entry", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'ins/komp/3/schwelle', kanal: 0, nr: 21, platz: 1 });
  s.zuordne({ pfad: 'ins/eq/4/b1/gain', kanal: 0, nr: 22, platz: 1 });
  s.zuordne({ pfad: 'ins/komp/3/ratio', kanal: 0, nr: 30, platz: 2 });
  s.zuordne({ pfad: 'deck/1/fader', kanal: 0, nr: 31, platz: 1 });
  s.ersetzeKnoepfe(1, [{ pfad: 'spur/3/bk/1', kanal: 0, nr: 40 }], 'bk');
  assert.deepEqual(ziele(s, 1), ['deck/1/fader', 'ins/eq/4/b1/gain', 'ins/komp/3/schwelle', 'spur/3/bk/1'], "modus 'bk' keeps own insert entries");
  const enc = [21, 22, 23].map((nr) => ({ pfad: 'x', kanal: 0, nr }));   // the encoders the follow drives
  const r = s.ersetzeKnoepfe(1, [{ pfad: 'spur/5/bk/1', kanal: 0, nr: 41 }], 'folgen', enc);
  assert.deepEqual(ziele(s, 1), ['deck/1/fader', 'spur/5/bk/1'], 'both own insert entries went');
  assert.deepEqual(ziele(s, 2), ['ins/komp/3/ratio'], 'a place that does not follow keeps its learned insert entry');
  assert.deepEqual(r.plaetze, [1]);
  // the same row on the new list: the other place keeps its entry as with a rack macro row (the follow pass never takes a learned row away)
  s.ersetzeKnoepfe(1, [{ pfad: 'ins/komp/3/ratio', kanal: 0, nr: 44 }], 'folgen');
  assert.deepEqual(ziele(s, 2), ['ins/komp/3/ratio']);
  assert.deepEqual(ziele(s, 1), ['deck/1/fader', 'ins/komp/3/ratio', 'spur/5/bk/1'], 'a bk entry on another control stays when neu has no bk entry');
});

test("ersetzeKnoepfe modus 'folgen': an insert entry learned by hand on a control the follow does not drive stays; a bk entry on a driven control beyond the new rows goes", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'ins/komp/3/schwelle', kanal: 0, nr: 21, platz: 1 });   // an encoder of the follow
  s.zuordne({ pfad: 'ins/komp/3/ratio', kanal: 0, nr: 60, platz: 1 });      // learned by hand on another control
  s.zuordne({ pfad: 'spur/2/bk/7', kanal: 0, nr: 27, platz: 1 });           // an encoder beyond the rows of a short stage
  const enc = [21, 22, 23, 24, 25, 26, 27, 28].map((nr) => ({ pfad: 'x', kanal: 0, nr }));
  s.ersetzeKnoepfe(1, [{ pfad: 'ins/lim/1/gain', kanal: 0, nr: 21 }], 'folgen', enc);
  assert.deepEqual(ziele(s, 1), ['ins/komp/3/ratio', 'ins/lim/1/gain'], 'hand-learned insert entry stays, the stale bk entry went');
});

test("ersetzeKnoepfe modus 'folgen': a strip entry goes only when target AND source are in auchWeg; hand entries stay, also on a source of neu; modus 'bk' ignores auchWeg", (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'ret/1/fader', kanal: 0, nr: 21, platz: 1 });          // written by the last pass: path and source are in auchWeg
  s.zuordne({ pfad: 'grp/2/send/1', kanal: 0, nr: 22, platz: 1 });         // learned by hand on another source: stays
  s.zuordne({ pfad: 'pm/fader', kanal: 0, nr: 23, platz: 1 });             // learned by hand, its source is in neu: stays (the new entry collides)
  s.zuordne({ pfad: 'ret/3/hall/decay', kanal: 0, nr: 24, platz: 3 });     // another place that does not follow: stays
  const auchWeg = [{ pfad: 'ret/1/fader', kanal: 0, nr: 21 }];
  s.ersetzeKnoepfe(1, [{ pfad: 'ins/komp/3/schwelle', kanal: 0, nr: 23 }], 'bk', [], { auchWeg });
  assert.deepEqual(ziele(s, 1), ['grp/2/send/1', 'pm/fader', 'ret/1/fader'], "modus 'bk' ignores auchWeg and strip entries");
  const r = s.ersetzeKnoepfe(1, [{ pfad: 'ins/komp/3/schwelle', kanal: 0, nr: 23 }], 'folgen', [], { auchWeg });
  assert.deepEqual(ziele(s, 1), ['grp/2/send/1', 'pm/fader'], 'ret/1/fader (auchWeg) went; the hand entries stayed');
  assert.deepEqual(r.kollidiert.map((z) => z.pfad), ['ins/komp/3/schwelle'], 'the new entry on the source of a hand entry collides');
  assert.deepEqual(ziele(s, 3), ['ret/3/hall/decay'], 'a place that does not follow keeps its strip entry');
  s.ersetzeKnoepfe(1, [{ pfad: 'ret/3/hall/decay', kanal: 0, nr: 30 }], 'folgen');
  assert.deepEqual(ziele(s, 3), ['ret/3/hall/decay'], 'even on a target of neu');
});

test('ersetzeKnoepfe modus folgen: a hand entry on the path the follow wrote, on another source, stays', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.zuordne({ pfad: 'ret/1/fader', kanal: 0, nr: 26, platz: 1 });          // learned by hand onto another knob of the place (replaced the follow's entry on encoder 21)
  s.ersetzeKnoepfe(1, [], 'folgen', [], { auchWeg: [{ pfad: 'ret/1/fader', kanal: 0, nr: 21 }] });
  assert.deepEqual(ziele(s, 1), ['ret/1/fader']);
});

test('LernAblauf.ersetze passes auchWeg through to the store', async (t) => {
  const x = ablauf(t);
  x.speicher.zuordne({ pfad: 'ret/2/fader', kanal: 0, nr: 21, platz: 2 });
  const r = await x.a.ersetze(2, [], 'folgen', [], { auchWeg: [{ pfad: 'ret/2/fader', kanal: 0, nr: 21 }] });
  assert.equal(r.stand, 'fertig');
  assert.deepEqual(r.plaetze, [2]);
  assert.deepEqual(ziele(x.speicher, 2), []);
});

// ---- point 1: one target may have several sources (the same pad in the four programs of an LPD8) ----
const padVier = (pfad, noten = [36, 35, 60, 36]) => noten.map((nr, i) => ({ pfad, kanal: i + 1, nr, typ: 'note', art: 'taste' }));
const quellenVon = (s, platz, pfad) => s.lies().zuordnungen.filter((z) => z.platz === platz && z.pfad === pfad).map((z) => `${z.kanal}:${z.nr}`).sort();

test('ersetzeKnoepfe: several note entries on one target (a pad in four programs) are all written; two cc entries on one target still keep the first only', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  const r = s.ersetzeKnoepfe(1, [...padVier('deck/1/pfl'), { pfad: 'spur/1/bk/1', kanal: 0, nr: 1 }, { pfad: 'spur/1/bk/1', kanal: 0, nr: 2 }], 'folgen');
  assert.equal(r.gesetzt.length, 5);
  assert.deepEqual(r.kollidiert, [{ pfad: 'spur/1/bk/1', kanal: 0, nr: 2 }]);
  assert.deepEqual(quellenVon(s, 1, 'deck/1/pfl'), ['1:36', '2:35', '3:60', '4:36']);
});

test('ersetzeKnoepfe: the same four entries again write nothing; a hand entry on the target keeps the target (the preset pad is skipped whole)', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  const neu = padVier('spur/1/bk/9').map((z) => ({ ...z, stufen: 3 }));
  assert.deepEqual(s.ersetzeKnoepfe(1, neu, 'folgen', [], {}).plaetze, [1]);
  assert.equal(quellenVon(s, 1, 'spur/1/bk/9').length, 4);
  assert.deepEqual(s.ersetzeKnoepfe(1, neu, 'folgen', [], { auchWeg: neu }).plaetze, [], 'identical table: no write');
  const e = ordner(t), h = new LernSpeicher(e);
  h.zuordne({ pfad: 'deck/1/pfl', kanal: 9, nr: 99, platz: 1, typ: 'note', art: 'taste' });   // by hand
  const r = h.ersetzeKnoepfe(1, padVier('deck/1/pfl'), 'folgen');
  assert.deepEqual([r.gesetzt.length, r.kollidiert.length], [0, 4]);
  assert.deepEqual(quellenVon(h, 1, 'deck/1/pfl'), ['9:99']);
});

test('ersetzeKnoepfe: what the follow wrote for a pad goes with auchWeg (target and source pairs); a source taken by a hand entry only skips that program', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  const alt = padVier('spur/1/bk/9').map((z) => ({ ...z, stufen: 3 }));
  s.ersetzeKnoepfe(1, alt, 'folgen');
  s.zuordne({ pfad: 'deck/1/play', kanal: 3, nr: 60, platz: 1, typ: 'note', art: 'taste' });   // by hand: replaces the program 3 entry on its source
  assert.deepEqual(quellenVon(s, 1, 'spur/1/bk/9'), ['1:36', '2:35', '4:36']);
  s.ersetzeKnoepfe(1, [], 'folgen', [], { auchWeg: alt });
  assert.deepEqual(s.lies().zuordnungen.map((z) => z.pfad), ['deck/1/play'], 'the three entries of the follow went, the hand entry stays');
  const e = ordner(t), h = new LernSpeicher(e);
  h.zuordne({ pfad: 'deck/1/play', kanal: 3, nr: 60, platz: 1, typ: 'note', art: 'taste' });
  const r = h.ersetzeKnoepfe(1, padVier('spur/1/bk/9'), 'folgen');
  assert.deepEqual([r.gesetzt.length, r.kollidiert.map((z) => z.kanal)], [3, [3]]);
});

test('zuordne: learning a target by hand removes every source of it (all four program entries of a pad)', (t) => {
  const d = ordner(t), s = new LernSpeicher(d);
  s.ersetzeKnoepfe(1, padVier('deck/1/pfl'), 'folgen');
  s.zuordne({ pfad: 'deck/1/pfl', kanal: 1, nr: 41, platz: 1, typ: 'note', art: 'taste' });
  assert.deepEqual(quellenVon(s, 1, 'deck/1/pfl'), ['1:41']);
});
