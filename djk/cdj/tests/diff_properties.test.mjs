// Properties of the diff and of planning over many sequences of wishes (spec 8.1 item 10): a plan applied gives an empty plan, remove then add gives
// the same tree, a new colliding name never renames an existing file, ids and names are never shared. Pure: seeded pseudo-random input on in-memory fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planen } from '../plan.ts';
import { vergleiche, schluessel } from '../diff.ts';
import { falte } from '../names.ts';
import { VORGABE_OPTIONEN } from '../assignment.ts';
import { sha, zeile, beats, zugang } from './source_helpers.mjs';

/** A small seeded generator (mulberry32): the same seed always gives the same run, so a failure can be repeated. */
function zufall(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const eintrag = (n, r) => ({ sha: sha(n), id: n, artwork_id: 0, stick_pfad: `/Contents/A/B/T${n}.mp3`, anlz_ordner: `/PIONEER/USBANLZ/P000/0000000${n}`,
  groesse: 1000 + (r() < 0.2 ? 1 : 0), sha_praefix: sha(n).slice(0, 16), titel: `T${n}`, kuenstler: null,
  teile: Object.fromEntries(['tags', 'cues', 'raster', 'cover', 'welle'].map((t) => [t, r() < 0.3 ? `${t}-x` : t])), inhalt_hash: r() < 0.1 ? 'h2' : 'h' });
const zufallsListe = (r, von = 12) => Array.from({ length: von }, (_, i) => i + 1).filter(() => r() < 0.5).sort(() => r() - 0.5).map((n) => eintrag(n, r));
const nachSchluessel = (l) => l.map(schluessel).sort();

test('diff: the groups partition both sides, for many random lists', () => {
  const r = zufall(7);
  for (let lauf = 0; lauf < 300; lauf++) {
    const soll = zufallsListe(r);
    const ist = zufallsListe(r);
    const v = vergleiche(soll, ist);
    const imSoll = [...v.neu, ...v.geaendert.map((g) => g.soll), ...v.gleich];
    const imIst = [...v.entfernt, ...v.geaendert.map((g) => g.ist), ...v.gleich];
    assert.deepEqual(nachSchluessel(imSoll), nachSchluessel(soll), `run ${lauf}: every wanted entry is in exactly one group`);
    assert.deepEqual(nachSchluessel(imIst), nachSchluessel(ist.filter((e) => soll.some((s) => schluessel(s) === schluessel(e))
      || v.entfernt.includes(e))), `run ${lauf}: every entry of the stick is in exactly one group`);
    for (const g of v.geaendert) assert.ok(g.warum.length > 0);
  }
});

test('diff: a list against itself is all equal; swapping the sides swaps new and removed', () => {
  const r = zufall(11);
  for (let lauf = 0; lauf < 200; lauf++) {
    const a = zufallsListe(r);
    const b = zufallsListe(r);
    const selbst = vergleiche(a, a);
    assert.deepEqual([selbst.neu.length, selbst.geaendert.length, selbst.entfernt.length, selbst.gleich.length], [0, 0, 0, a.length]);
    const vor = vergleiche(a, b);
    const zurueck = vergleiche(b, a);
    assert.deepEqual(nachSchluessel(vor.neu), nachSchluessel(zurueck.entfernt));
    assert.deepEqual(nachSchluessel(vor.entfernt), nachSchluessel(zurueck.neu));
    assert.deepEqual(nachSchluessel(vor.geaendert.map((g) => g.soll)), nachSchluessel(zurueck.geaendert.map((g) => g.soll)));
  }
});

// ---------------------------------------------------------------- planning over random sequences

const N = 7;
const STICK = 'zufall';
const LEER = { version: 1, stick: STICK, herkunft: 'leer', tracks: [] };

/** Seven tracks; the first five share artist, album and title (every cleaned name collides), two have their own. */
function quelle() {
  const zeilen = Array.from({ length: N }, (_, i) => zeile(i + 1, i < 5 ? { titel: 'Same', kuenstler: 'Same', release: 'Same' } : {}));
  const inhalt = Object.fromEntries(zeilen.map((z) => [z.sha, { beats: beats(16) }]));
  const z = zugang({ zeilen, inhalt });
  z.cover = async (pfad) => (Number(/t(\d+)\.mp3$/.exec(pfad)[1]) % 2 === 0 ? { klein: Buffer.alloc(10), gross: Buffer.alloc(20) } : null);
  return z;
}
const ctx = (z, shas, manifest, o = {}) => ({ stickId: STICK, wurzel: null, z,
  wunsch: { saetze: [], listen: [], shas, optionen: { ...VORGABE_OPTIONEN, ...o }, rev: 0 }, manifest,
  stick: { frei: 1024 ** 4, grenze_bytes: 4 * 1024 ** 3 - 1 } });
const anwenden = (plan) => ({ version: 1, stick: STICK, herkunft: 'register', tracks: plan.satz.map((e) => ({ ...e })) });
const leer = (p) => p.neu.length + p.geaendert.length + p.entfernt.length === 0;

test('planning: whatever the sequence of wishes, a plan applied gives an empty plan and names, ids and folders stay unique and fixed', async () => {
  const r = zufall(2026);
  const z = quelle();
  let manifest = LEER;
  const festgelegt = new Map();                                              // sha -> [id, path, folder, artwork id] as long as the track is on the stick
  for (let schritt = 0; schritt < 60; schritt++) {
    const wahl = Array.from({ length: N }, (_, i) => sha(i + 1)).filter(() => r() < 0.55).sort(() => r() - 0.5);
    const spiegeln = r() < 0.7;
    const plan = await planen(ctx(z, wahl, manifest, { spiegeln }));
    const ziel = anwenden(plan);
    const wo = `step ${schritt}`;

    // never shared: ids, folded paths, analysis folders, artwork ids
    const eindeutig = (f) => { const l = ziel.tracks.map(f); assert.equal(new Set(l).size, l.length, `${wo}: ${l.join(' ')}`); };
    eindeutig((e) => e.id);
    eindeutig((e) => falte(e.stick_pfad));
    eindeutig((e) => e.anlz_ordner.toLowerCase());
    for (const e of ziel.tracks.filter((x) => x.artwork_id > 0)) assert.ok(ziel.tracks.filter((x) => x.artwork_id === e.artwork_id).length === 1, wo);

    // never renamed: a track that stays keeps its id, path, folder and artwork id
    for (const e of ziel.tracks) {
      const alt = festgelegt.get(e.sha);
      if (alt) assert.deepEqual([e.id, e.stick_pfad, e.anlz_ordner], alt.slice(0, 3), `${wo}: ${e.sha} was renamed`);
    }
    festgelegt.clear();
    for (const e of ziel.tracks) festgelegt.set(e.sha, [e.id, e.stick_pfad, e.anlz_ordner]);

    // mirroring: the stick holds exactly the wish; not mirroring: the wish and what was there
    const erwartet = new Set(wahl);
    if (!spiegeln) for (const e of manifest.tracks) erwartet.add(e.sha);
    assert.deepEqual(ziel.tracks.map((e) => e.sha).sort(), [...erwartet].sort(), `${wo}: target state`);

    // applied, planned again: nothing to do
    const nochmal = await planen(ctx(z, wahl, ziel, { spiegeln }));
    assert.ok(leer(nochmal), `${wo}: a second plan is not empty: ${JSON.stringify([nochmal.neu.length, nochmal.geaendert.length, nochmal.entfernt.length])}`);
    assert.equal(nochmal.gleich, wahl.length);
    manifest = ziel;
  }
});

test('planning: removing a set of tracks and adding them again gives the same tree, in any order of the wish', async () => {
  const r = zufall(99);
  const z = quelle();
  for (let lauf = 0; lauf < 20; lauf++) {
    const alle = Array.from({ length: N }, (_, i) => sha(i + 1)).sort(() => r() - 0.5);
    const erst = anwenden(await planen(ctx(z, alle, LEER)));
    const weg = alle.filter(() => r() < 0.5);
    const geblieben = alle.filter((s) => !weg.includes(s));
    const ohne = anwenden(await planen(ctx(z, geblieben, erst)));
    assert.equal(ohne.tracks.length, geblieben.length);
    const wieder = anwenden(await planen(ctx(z, alle, ohne)));
    const baum = (m) => m.tracks.map((e) => [e.sha, e.id, e.stick_pfad, e.anlz_ordner, e.artwork_id]).sort();
    // the removed tracks come back under the names and ids they had, except an artwork id (those are never reused)
    const ohneArt = (m) => baum(m).map((l) => l.slice(0, 4));
    assert.deepEqual(ohneArt(wieder), ohneArt(erst), `run ${lauf}`);
  }
});
