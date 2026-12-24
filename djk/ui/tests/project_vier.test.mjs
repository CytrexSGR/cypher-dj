// Project format /4: the places array, the loop player, what the format refuses, and the machine history file with one key per place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { neuesProjekt, pruefeProjekt, pruefeFehler, loopDeckSpuren } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { normalisiere } from '../project/storage.ts';
import { leereDatei, leseDatei } from '../project/machine_history.ts';
import { loadProjects } from '../../tools/golden_coverage.mjs';
import { pultPlaces, pultPlaceKinds, pultFencedLoopTracks } from '../../contract/pult.ts';
import { livePlayer } from './support/project.mjs';

const LOOPS = pultPlaceKinds.indexOf('loops');
const SHA = 'a'.repeat(64);
const zelle = (n) => ({ name: `cell ${n}`, farbe: n % 16, art: 'loop', sha256: SHA, beats: 4, bpm: 120, gain_db: -n });
const spurenDesPlayers = (p) => loopDeckSpuren(p, p.gruppen.find((g) => g.id === p.loopplayer));
const lies = (doc) => { const r = pruefeProjekt(structuredClone(doc)); assert.ok('projekt' in r, JSON.stringify(r)); return r.projekt; };

// a live project with a cell on every player track and a send into a player return
function belegt() {
  let p = livePlayer();
  const befehle = spurenDesPlayers(p).map((s, i) => ({ befehl: 'zelle_setzen', spur_id: s.id, index: 1 + i, zelle: zelle(i) }));
  befehle.push({ befehl: 'loopdeck_send', spur_id: spurenDesPlayers(p)[0].id, ziel: 'hall', db: -6 });
  return JSON.parse(JSON.stringify(fuehreListeAus(p, befehle).projekt));
}

test('the console has one place of kind loops and a player of eight tracks', () => {
  assert.equal(pultPlaceKinds.filter((k) => k === 'loops').length, 1);
  assert.equal(pultFencedLoopTracks, 8);
  assert.equal(belegt().format, 'cypherdj-projekt/4');
});

test('a /4 file reads again to the same bytes', () => {
  const v = lies(belegt());
  const text = JSON.stringify(normalisiere(v));
  assert.equal(JSON.stringify(normalisiere(lies(JSON.parse(text)))), text);
});

test('unknown fields of a place entry are ignored on read (D5), they do not fail and they stay', () => {
  const doc = belegt();
  const FREI = doc.plaetze.findIndex((e, i) => i > 0 && i !== LOOPS && e.typ === 'leer');
  doc.plaetze[FREI] = { typ: 'leer', quelle: { art: 'extern', nr: 2 } };
  doc.plaetze[0] = { ...doc.plaetze[0], zukunft: true };
  const w = lies(doc);
  assert.equal(w.plaetze[FREI].typ, 'leer');
  assert.deepEqual(w.plaetze[FREI].quelle, { art: 'extern', nr: 2 });
  assert.equal(w.plaetze[0].zukunft, true);
  doc.plaetze[LOOPS] = { ...doc.plaetze[LOOPS], zukunft: 1 };
  assert.ok('projekt' in pruefeProjekt(structuredClone(doc)));
});

test('/4 refuses what the format does not allow', () => {
  const base = lies(belegt());
  const fehler = (aend) => { const d = JSON.parse(JSON.stringify(base)); aend(d); return pruefeFehler(d); };
  assert.equal(fehler(() => {}), null);
  assert.match(fehler((d) => { d.plaetze.pop(); }), new RegExp(`^plaetze: array of ${pultPlaces} entries expected$`));
  assert.match(fehler((d) => { d.plaetze.push({ typ: 'leer' }); }), new RegExp(`^plaetze: array of ${pultPlaces} entries expected$`));
  assert.match(fehler((d) => { d.plaetze[LOOPS] = { typ: 'leer' }; }), new RegExp(`plaetze\\[${LOOPS}\\]`));
  assert.match(fehler((d) => { d.plaetze[LOOPS] = { typ: 'loops', gruppe: 'g999' }; }), new RegExp(`plaetze\\[${LOOPS}\\]`));
  assert.match(fehler((d) => { d.plaetze[0] = { typ: 'loops', gruppe: d.loopplayer }; }), /plaetze\[0\]/);
  assert.match(fehler((d) => { delete d.loopplayer; }), /loopplayer/);
  assert.match(fehler((d) => { d.loopplayer = 'g999'; }), /loopplayer/);
  assert.match(fehler((d) => { delete d.spuren.find((s) => s.nr === 3).ausgang; }), new RegExp(`exactly ${pultFencedLoopTracks} member tracks`));
  assert.match(fehler((d) => { d.format = 'cypherdj-projekt/5'; }), /^format: .* cannot be opened/);
  // a live file needs the places array, a production one must not have it
  const prod = JSON.parse(JSON.stringify(neuesProjekt('p')));
  prod.plaetze = [];
  assert.match(pruefeFehler(prod) ?? '', /plaetze|live/);
});

test('the machine history keeps one key per place; a key outside the console is dropped', () => {
  const lauf = { start_beat: 0, eintraege: [{ muster: 1, ab_beat: 0 }], fill: [] };
  const alle = Array.from({ length: pultPlaces }, (_, i) => String(i + 1));
  assert.equal(leereDatei().schema, 2);
  assert.deepEqual(Object.keys(leereDatei().plaetze), alle);
  const d = leseDatei({ schema: 2, plaetze: Object.fromEntries([...alle, String(pultPlaces + 1)].map((k) => [k, [lauf]])) });
  assert.deepEqual(Object.keys(d.plaetze).filter((k) => d.plaetze[k].length), alle);
});

// ---- the corpus ---------------------------------------------------------------------------------------------------------------------
const KORPUS = process.env.CYPHERDJ_CORPUS || '';   // the corpus lives outside the repo; unset means skip
test('every corpus project opens: the live one has the places of the console and the player', { skip: !(KORPUS && fs.existsSync(KORPUS)) && 'no corpus (set CYPHERDJ_CORPUS)' }, () => {
  const alle = loadProjects(KORPUS);
  assert.ok(alle.length >= 78, `${alle.length} projects`);
  let live = 0;
  for (const { name, doc } of alle) {
    const v = normalisiere(lies(doc));
    assert.equal(v.format, 'cypherdj-projekt/4', name);
    if (doc.live !== true) {
      assert.equal(v.plaetze, undefined, name);
      assert.equal(v.loopplayer, undefined, name);
      continue;
    }
    live++;
    assert.equal(v.plaetze.length, pultPlaces, name);
    assert.deepEqual(v.plaetze[LOOPS], { typ: 'loops', gruppe: v.loopplayer }, name);
    assert.equal(spurenDesPlayers(v).length, pultFencedLoopTracks, name);
  }
  assert.ok(live >= 1, 'the corpus holds a live project');
});
