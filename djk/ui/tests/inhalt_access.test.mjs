// The access layer of the page server (ui/inhalt/access.ts): producer path, correction path, merged read, fehlt, zusammenfassung.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang, ERZEUGTE_ARTEN } from '../inhalt/access.ts';
import { pruefeVerschmolzen } from '../inhalt/envelope.ts';

const SHA = 'cd' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const ANDERE = 'ef' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const JETZT = new Date('2026-12-02T08:00:00Z');
const mitZugang = async (f) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'inhalt-zugang-'));
  try { await f(new InhaltZugang({ ablage: new InhaltAblage({ ordner: d }), jetzt: () => JETZT }), d); } finally { fs.rmSync(d, { recursive: true, force: true }); }
};
const umschlag = (art, eintraege, o = {}) => ({
  format: 'cypherdj-inhalt/1', art, quelle_sha: o.sha ?? SHA, ara: ['noten', 'tempo', 'takte', 'stimmung', 'tonarten', 'akkorde'].includes(art),
  erzeuger: { name: 'test', version: '1' }, grad: o.grad ?? 'erkannt', erzeugt: '2026-12-02T07:00:00Z', eintraege,
});
const beat = (s, eins = false) => ({ s, eins, konf: null });
const beats = (...ss) => ss.map((s) => beat(s));
const code = async (p) => { try { await p; } catch (e) { return e.code; } return null; };
const tempo120 = () => umschlag('tempo', [{ s: 0, viertel: 0 }, { s: 10, viertel: 20 }]);

test('producer write then merged read; one layer reads as stored', async () => {
  await mitZugang(async (z) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 0.5, 1)));
    const m = await z.lies(SHA, 'beats');
    assert.equal(m.eintraege.length, 3);
    assert.equal(m.grad, 'erkannt');
    assert.equal(m.korrigiert, 0);
    assert.ok(m.eintraege.every((e) => e.grad === 'erkannt'));
    assert.equal(pruefeVerschmolzen(m), null);
    const roh = await z.lies(SHA, 'beats', { schicht: 'erkannt' });
    assert.equal(roh.eintraege[0].grad, undefined);
    assert.equal(await z.lies(SHA, 'beats', { schicht: 'korrektur' }), null);
    assert.equal(await z.lies(SHA, 'onsets'), null);
  });
});

test('a correction survives a newer producer run with other entries', async () => {
  await mitZugang(async (z) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 1, 2, 3, 4)));
    const r = await z.schreibeKorrektur(SHA, 'beats', { bereich: [1.5, 3.5], eintraege: [beat(2.1, true), beat(3.1)], grad: 'justiert', von: 'andreas' });
    assert.equal(r.stuecke, 1);
    let m = await z.lies(SHA, 'beats');
    assert.deepEqual(m.eintraege.map((e) => e.s), [0, 1, 2.1, 3.1, 4]);
    assert.equal(m.grad, 'erkannt');   // the lowest grade of all entries
    assert.equal(m.korrigiert, 1);
    // a newer producer run with different detections everywhere
    await z.schreibeErkannt(umschlag('beats', beats(0.1, 1.1, 1.9, 2.9, 3.9, 4.1)));
    m = await z.lies(SHA, 'beats');
    assert.deepEqual(m.eintraege.map((e) => e.s), [0.1, 1.1, 2.1, 3.1, 3.9, 4.1]);
    assert.deepEqual(m.eintraege.map((e) => e.grad), ['erkannt', 'erkannt', 'justiert', 'justiert', 'erkannt', 'erkannt']);
    const k = await z.lies(SHA, 'beats', { schicht: 'korrektur' });
    assert.equal(k.stuecke.length, 1);
    assert.equal(k.stuecke[0].achse, 's');
    assert.equal(k.stuecke[0].zeit, '2026-12-02T08:00:00Z');
  });
});

test('bestaetigt replaces justiert of the same range; another range is appended', async () => {
  await mitZugang(async (z) => {
    const st = (grad, ...ss) => ({ bereich: [0, 10], eintraege: ss.map((s) => beat(s)), grad, von: 'andreas' });
    assert.equal((await z.schreibeKorrektur(SHA, 'beats', st('justiert', 1, 2))).stuecke, 1);
    assert.equal((await z.schreibeKorrektur(SHA, 'beats', st('bestaetigt', 1, 2.5))).stuecke, 1);
    const k = await z.lies(SHA, 'beats', { schicht: 'korrektur' });
    assert.equal(k.stuecke.length, 1);
    assert.equal(k.stuecke[0].grad, 'bestaetigt');
    assert.deepEqual(k.stuecke[0].eintraege.map((e) => e.s), [1, 2.5]);
    assert.equal((await z.schreibeKorrektur(SHA, 'beats', { bereich: [10, 20], eintraege: [beat(11)], grad: 'justiert', von: 'andreas' })).stuecke, 2);
    const m = await z.lies(SHA, 'beats');
    assert.equal(m.grad, 'justiert');
    assert.equal(m.korrigiert, 2);
    assert.deepEqual(m.eintraege.map((e) => e.grad), ['bestaetigt', 'bestaetigt', 'justiert']);
  });
});

test('nimmZurueck removes the pieces with an equal range and keeps the others', async () => {
  await mitZugang(async (z) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 1, 2)));
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [0, 1.5], eintraege: [beat(0.2)], grad: 'justiert', von: 'a' });
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [1.5, 3], eintraege: [beat(2.2)], grad: 'justiert', von: 'a' });
    assert.deepEqual(await z.nimmZurueck(SHA, 'beats', [0, 1.5]), { stuecke: 1 });
    assert.deepEqual(await z.nimmZurueck(SHA, 'beats', [7, 8]), { stuecke: 1 });   // no equal range: nothing removed
    let m = await z.lies(SHA, 'beats');
    assert.deepEqual(m.eintraege.map((e) => e.s), [0, 1, 2.2]);
    assert.deepEqual(await z.nimmZurueck(SHA, 'beats', [1.5, 3]), { stuecke: 0 });
    m = await z.lies(SHA, 'beats');
    assert.deepEqual(m.eintraege.map((e) => e.s), [0, 1, 2]);
    assert.equal(m.korrigiert, 0);
    assert.deepEqual(await z.nimmZurueck(SHA, 'onsets', null), { stuecke: 0 });   // nothing to remove, nothing created
  });
});

test('single-value kind: whole-source correction with bereich null', async () => {
  await mitZugang(async (z) => {
    const st = { a4_hz: 440, cent: new Array(12).fill(0), grundton: 0, name: 'A440' };
    await z.schreibeErkannt(umschlag('stimmung', [{ ...st, a4_hz: 442 }]));
    assert.equal((await z.schreibeKorrektur(SHA, 'stimmung', { bereich: null, eintraege: [st], grad: 'bestaetigt', von: 'andreas' })).stuecke, 1);
    const m = await z.lies(SHA, 'stimmung');
    assert.equal(m.eintraege.length, 1);
    assert.equal(m.eintraege[0].a4_hz, 440);
    assert.equal(m.grad, 'bestaetigt');
    assert.equal(await code(z.schreibeKorrektur(SHA, 'stimmung', { bereich: [0, 1], eintraege: [st], grad: 'justiert', von: 'a' })), 'bereich_einzelwert');
  });
});

test('quarter fields are recomputed from the merged tempo, the seconds stay', async () => {
  await mitZugang(async (z) => {
    const ton = { grundton: 0, intervalle: [0, 2, 4, 5, 7, 9, 11, 0, 0, 0, 0, 0].slice(0, 12), name: 'C major' };
    await z.schreibeErkannt(umschlag('tonarten', [{ ...ton, s: 2, viertel: 99 }]));
    // without a tempo the entry stays as written
    assert.equal((await z.lies(SHA, 'tonarten')).eintraege[0].viertel, 99);
    await z.schreibeErkannt(tempo120());
    let m = await z.lies(SHA, 'tonarten');
    assert.equal(m.eintraege[0].s, 2);
    assert.equal(m.eintraege[0].viertel, 4);
    // a corrected tempo moves the quarters, not the second
    await z.schreibeKorrektur(SHA, 'tempo', { bereich: [0, 100], eintraege: [{ s: 0, viertel: 0 }, { s: 10, viertel: 10 }], grad: 'justiert', von: 'andreas' });
    m = await z.lies(SHA, 'tonarten');
    assert.equal(m.eintraege[0].s, 2);
    assert.equal(m.eintraege[0].viertel, 2);
    assert.equal(pruefeVerschmolzen(m), null);
  });
});

test('refusals: producer grade, invalid envelope, wrong source, bad kind, bad piece', async () => {
  await mitZugang(async (z, d) => {
    assert.equal(await code(z.schreibeErkannt(umschlag('beats', beats(0, 1), { grad: 'justiert' }))), 'grad_erkannt');
    assert.equal(await code(z.schreibeErkannt(umschlag('beats', beats(0, 1), { grad: 'bestaetigt' }))), 'grad_erkannt');
    assert.equal(await code(z.schreibeErkannt(umschlag('beats', beats(1, 0)))), 'reihenfolge');
    assert.equal(await code(z.schreibeErkannt(umschlag('beats', [], { grad: 'erkannt' }))), 'erkannt_leer');
    assert.equal(await code(z.schreibeErkannt({ ...umschlag('beats', beats(0)), quelle_sha: 'abc' })), 'quelle_sha');
    assert.equal(await code(z.lies(SHA, 'nope')), 'art_unbekannt');
    assert.equal(await code(z.lies('abc', 'beats')), 'sha_ungueltig');
    assert.equal(await code(z.schreibeKorrektur(SHA, 'beats', { bereich: [0, 1], eintraege: [beat(5)], grad: 'justiert', von: 'a' })), 'stueck_ausserhalb');
    assert.equal(await code(z.schreibeKorrektur(SHA, 'beats', { bereich: [0, 1], eintraege: [beat(0.5)], grad: 'erkannt', von: 'a' })), 'stueck_grad');
    assert.equal(await code(z.schreibeKorrektur(SHA, 'beats', { bereich: [0, 1], eintraege: [beat(0.5)], grad: 'justiert', von: '' })), 'von');
    const e = await z.schreibeErkannt(umschlag('beats', beats(1, 0))).catch((x) => x);
    assert.equal(typeof e.text, 'string');
    assert.match(e.message, /^reihenfolge: /);
    assert.deepEqual(fs.existsSync(path.join(d, SHA.slice(0, 2), SHA, 'beats.json')), false);   // nothing written by a refused call
  });
});

test('a damaged file is inhalt_defekt, not a crash', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 1)));
    fs.writeFileSync(path.join(d, SHA.slice(0, 2), SHA, 'beats.json'), '{"format": "x"}');
    assert.equal(await code(z.lies(SHA, 'beats')), 'inhalt_defekt');
  });
});

test('fehlt lists only the missing kinds (a correction counts as present)', async () => {
  await mitZugang(async (z) => {
    assert.deepEqual(await z.fehlt(SHA, ERZEUGTE_ARTEN), [...ERZEUGTE_ARTEN]);
    await z.schreibeErkannt(umschlag('beats', beats(0, 1)));
    await z.schreibeErkannt(umschlag('onsets', [], { grad: 'initial' }));
    await z.schreibeKorrektur(SHA, 'tempo', { bereich: [0, 10], eintraege: [{ s: 0, viertel: 0 }, { s: 5, viertel: 10 }], grad: 'justiert', von: 'a' });
    const rest = await z.fehlt(SHA, ERZEUGTE_ARTEN);
    assert.deepEqual(rest, ERZEUGTE_ARTEN.filter((a) => !['beats', 'onsets', 'tempo'].includes(a)));
    await z.nimmZurueck(SHA, 'tempo', [0, 10]);
    assert.ok((await z.fehlt(SHA, ['tempo'])).includes('tempo'));
    assert.deepEqual(await z.fehlt(ANDERE, ['beats']), ['beats']);
  });
});

test('zusammenfassung counts entries and corrections per kind', async () => {
  await mitZugang(async (z, d) => {
    assert.deepEqual(await z.zusammenfassung(SHA), { quelle_sha: SHA, quelle: null, arten: {} });
    await z.schreibeErkannt(umschlag('beats', beats(0, 1, 2)));
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [0.5, 1.5], eintraege: [beat(1.2)], grad: 'justiert', von: 'a' });
    await z.schreibeErkannt(tempo120());
    await new InhaltAblage({ ordner: d }).quelleMerken(SHA, { frames: 44100, sr: 44100, kanaele: 2, pfad: '/x.wav' });
    const s = await z.zusammenfassung(SHA);
    assert.equal(s.quelle_sha, SHA);
    assert.equal(s.quelle.erster_pfad, '/x.wav');
    assert.deepEqual(Object.keys(s.arten).sort(), ['beats', 'tempo']);
    assert.deepEqual(s.arten.beats, { grad: 'erkannt', erzeuger: { name: 'test', version: '1' }, eintraege: 3, korrigiert: 1 });
    assert.equal(s.arten.tempo.korrigiert, 0);
  });
});

test('parallel corrections of one source are serialised by the lock (no lost piece)', async () => {
  await mitZugang(async (z) => {
    await Promise.all([0, 1, 2, 3, 4].map((i) => z.schreibeKorrektur(SHA, 'beats', { bereich: [i * 10, i * 10 + 5], eintraege: [beat(i * 10 + 1)], grad: 'justiert', von: 'a' })));
    assert.equal((await z.lies(SHA, 'beats', { schicht: 'korrektur' })).stuecke.length, 5);
  });
});

// ---- slice 2, task 1: the synchronous read (D1) ------------------------------------------------------------------------------------------

const sync = (z, sha, art, o) => { try { return z.liesSync(sha, art, o); } catch (e) { return { fehler: e.code }; } };
const asyncLies = async (z, sha, art, o) => { try { return await z.lies(sha, art, o); } catch (e) { return { fehler: e.code }; } };

test('liesSync gives the same merged view as lies, for every kind of the fixture, with and without an overlay', async () => {
  await mitZugang(async (z) => {
    await z.schreibeErkannt(tempo120());
    await z.schreibeErkannt(umschlag('beats', [beat(0.1, true), beat(0.6), beat(1.1), beat(1.6), beat(2.1)]));
    await z.schreibeErkannt(umschlag('takte', [{ zaehler: 4, nenner: 4, s: 0.1, viertel: 0 }]));
    const c = [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1];
    await z.schreibeErkannt(umschlag('tonarten', [{ grundton: 0, intervalle: c, name: 'C major', s: 0, viertel: 0 }, { grundton: 2, intervalle: c, name: 'D major', s: 4, viertel: 0 }]));
    await z.schreibeErkannt(umschlag('stimmung', [{ a4_hz: 440, cent: Array(12).fill(0), grundton: 0, name: 'x' }]));
    await z.schreibeErkannt(umschlag('onsets', [{ s: 0.2, staerke: 1 }, { s: 0.7, staerke: 0.5 }]));
    const arten = ['tempo', 'beats', 'takte', 'tonarten', 'stimmung', 'onsets', 'noten', 'lautheit'];
    for (const art of arten) assert.deepEqual(z.liesSync(SHA, art), await z.lies(SHA, art), art);
    // with an overlay: a corrected tempo map moves the quarters of the quarter kinds in both reads
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [0.5, 1.2], eintraege: [beat(0.65, true), beat(1.15)], grad: 'justiert', von: 'andreas' });
    await z.schreibeKorrektur(SHA, 'tempo', { bereich: [5, 20], eintraege: [{ s: 6, viertel: 12 }, { s: 12, viertel: 30 }], grad: 'justiert', von: 'andreas' });
    await z.schreibeKorrektur(SHA, 'stimmung', { bereich: null, eintraege: [{ a4_hz: 442, cent: Array(12).fill(0), grundton: 0, name: 'y' }], grad: 'bestaetigt', von: 'andreas' });
    for (const art of arten) assert.deepEqual(z.liesSync(SHA, art), await z.lies(SHA, art), `${art} with overlay`);
    for (const schicht of ['erkannt', 'korrektur']) {
      for (const art of ['beats', 'tempo', 'onsets']) assert.deepEqual(z.liesSync(SHA, art, { schicht }), await z.lies(SHA, art, { schicht }), `${art} ${schicht}`);
    }
    assert.equal(z.liesSync(SHA, 'beats').korrigiert, 1);
    assert.equal(pruefeVerschmolzen(z.liesSync(SHA, 'tonarten')), null);
  });
});

test('liesSync of an unknown sha or kind is null; a malformed sha or kind throws like lies', async () => {
  await mitZugang(async (z) => {
    assert.equal(z.liesSync(SHA, 'beats'), null);
    assert.equal(z.liesSync(ANDERE, 'tempo', { schicht: 'korrektur' }), null);
    assert.equal(sync(z, 'zz', 'beats').fehler, (await asyncLies(z, 'zz', 'beats')).fehler);
    assert.equal(sync(z, SHA, 'nope').fehler, 'art_unbekannt');
  });
});

test('liesSync of a broken file throws inhalt_defekt like lies', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 1)));
    const o = path.join(d, SHA.slice(0, 2), SHA);
    fs.writeFileSync(path.join(o, 'beats.json'), '{ not json');
    assert.equal(sync(z, SHA, 'beats').fehler, 'inhalt_defekt');
    assert.equal((await asyncLies(z, SHA, 'beats')).fehler, 'inhalt_defekt');
    fs.writeFileSync(path.join(o, 'beats.json'), JSON.stringify({ format: 'cypherdj-inhalt/1' }));   // valid JSON, wrong shape
    assert.equal(sync(z, SHA, 'beats').fehler, 'inhalt_defekt');
    await z.schreibeErkannt(umschlag('beats', beats(0, 1)));
    fs.writeFileSync(path.join(o, 'beats.korrektur.json'), 'x');
    assert.equal(sync(z, SHA, 'beats').fehler, 'inhalt_defekt');
  });
});

// ---- derived sources (slice 2, C8): a stem links back to its mix and inherits what cannot differ -----------------------------------------
const STEM = '12' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const stemMitEltern = async (z, d, eltern = SHA) => {
  const a = new InhaltAblage({ ordner: d });
  await a.quelleMerken(eltern, { frames: 100, sr: 48000, kanaele: 2, pfad: '/mix.wav' });
  await a.quelleMerken(STEM, { frames: 100, sr: 48000, kanaele: 2, pfad: '/stem.wav' }, { sha: eltern, art: 'stem', name: 'drums' });
  return a;
};

test('a stem without own beats reads the parent merged beats with geerbt and its own quelle_sha', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 0.5, 1)));
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [0.4, 0.6], eintraege: [beat(0.55)], grad: 'justiert', von: 'andreas' });
    await stemMitEltern(z, d);
    const m = await z.lies(STEM, 'beats');
    assert.equal(m.quelle_sha, STEM);
    assert.equal(m.geerbt, SHA);
    assert.deepEqual(m.eintraege.map((e) => e.s), [0, 0.55, 1]);
    assert.equal(m.eintraege[1].grad, 'justiert');
    assert.equal(pruefeVerschmolzen(m), null);
    assert.equal((await z.lies(SHA, 'beats')).geerbt, undefined);
    assert.equal(await z.lies(STEM, 'beats', { schicht: 'erkannt' }), null);   // nothing is stored for the stem
  });
});

test('an own beats file of the stem wins (no geerbt)', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 0.5, 1)));
    await stemMitEltern(z, d);
    await z.schreibeErkannt(umschlag('beats', beats(0.1, 0.6), { sha: STEM }));
    const m = await z.lies(STEM, 'beats');
    assert.equal(m.geerbt, undefined);
    assert.deepEqual(m.eintraege.map((e) => e.s), [0.1, 0.6]);
  });
});

test('an own correction of the stem is applied on top of the inherited entries', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 0.5, 1)));
    await stemMitEltern(z, d);
    await z.schreibeKorrektur(STEM, 'beats', { bereich: [0.4, 0.6], eintraege: [beat(0.45)], grad: 'bestaetigt', von: 'andreas' });
    const m = await z.lies(STEM, 'beats');
    assert.deepEqual(m.eintraege.map((e) => e.s), [0, 0.45, 1]);
    assert.equal(m.geerbt, SHA);
    assert.equal(m.korrigiert, 1);
    assert.equal(m.quelle_sha, STEM);
    assert.equal(pruefeVerschmolzen(m), null);
    assert.deepEqual((await z.lies(SHA, 'beats')).eintraege.map((e) => e.s), [0, 0.5, 1]);   // the parent is untouched
  });
});

test('quarter kinds of a stem follow the inherited tempo; tempo, takte, tonarten, stimmung are inherited', async () => {
  await mitZugang(async (z, d) => {
    const ton = { grundton: 0, intervalle: [0, 2, 4, 5, 7, 9, 11, 0, 0, 0, 0, 0], name: 'C major' };
    await z.schreibeErkannt(tempo120());
    await z.schreibeErkannt(umschlag('tonarten', [{ ...ton, s: 2, viertel: 4 }]));
    await z.schreibeErkannt(umschlag('stimmung', [{ a4_hz: 440, cent: new Array(12).fill(0), grundton: 0, name: 'A440' }]));
    await z.schreibeErkannt(umschlag('takte', [{ zaehler: 4, nenner: 4, s: 0, viertel: 0 }]));
    await stemMitEltern(z, d);
    for (const art of ['tempo', 'takte', 'tonarten', 'stimmung']) assert.equal((await z.lies(STEM, art)).geerbt, SHA, art);
    assert.equal((await z.lies(STEM, 'tonarten')).eintraege[0].viertel, 4);
  });
});

test('noten, onsets, lautheit, kurve are never inherited', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('onsets', [{ s: 1, staerke: 0.5 }]));
    await z.schreibeErkannt(umschlag('lautheit', [{ lufs_integriert: -9, true_peak_db: -1, lufs_je_takt: [] }]));
    await z.schreibeErkannt(umschlag('kurve', [{ sr: 100, hop: 1, f0_ct: [1], konf: [1] }]));
    await z.schreibeErkannt(umschlag('noten', [{ frequenz_hz: 440, ton: 69, lautstaerke: 0.5, start_s: 0, anschlag_s: 0, noten_dauer_s: 1, signal_dauer_s: 1 }]));
    await stemMitEltern(z, d);
    for (const art of ['noten', 'onsets', 'lautheit', 'kurve']) assert.equal(await z.lies(STEM, art), null, art);
    assert.deepEqual(await z.fehlt(STEM, ['onsets', 'lautheit']), ['onsets', 'lautheit']);
  });
});

test('a link to an unknown parent reads null; a link is followed one step only', async () => {
  await mitZugang(async (z, d) => {
    await stemMitEltern(z, d, ANDERE);   // ANDERE has no content at all
    assert.equal(await z.lies(STEM, 'beats'), null);
    assert.deepEqual(await z.zusammenfassung(STEM).then((s) => s.arten), {});
    // a record edited by hand into a chain is not followed
    const mitte = 'ab' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
    await z.schreibeErkannt(umschlag('beats', beats(0, 1), { sha: ANDERE }));
    const a = new InhaltAblage({ ordner: d });
    await a.quelleMerken(mitte, { frames: 1, sr: 1, kanaele: 1, pfad: '/m.wav' });
    const q = await a.liesDatei(mitte, 'quelle.json');
    await a.schreibeDatei(mitte, 'quelle.json', { ...q, abgeleitet_von: { sha: ANDERE, art: 'stem' } });
    await a.schreibeDatei(STEM, 'quelle.json', { ...(await a.liesDatei(STEM, 'quelle.json')), abgeleitet_von: { sha: mitte, art: 'stem' } });
    assert.equal(await z.lies(STEM, 'beats'), null);
  });
});

test('quelleMerken: a chain stem -> stem is refused with abgeleitet_kette, a bad link with abgeleitet_von, an existing record only gains a missing link', async () => {
  await mitZugang(async (z, d) => {
    const a = await stemMitEltern(z, d);
    const ENKEL = '34' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
    assert.equal(await code(a.quelleMerken(ENKEL, { frames: 1, sr: 1, kanaele: 1, pfad: '/e.wav' }, { sha: STEM, art: 'stem' })), 'abgeleitet_kette');
    assert.equal(await a.liesDatei(ENKEL, 'quelle.json'), null);
    for (const falsch of [{ sha: SHA, art: 'freeze' }, { sha: 'abc', art: 'stem' }, { sha: ENKEL, art: 'stem' }, 'x']) {
      assert.equal(await code(a.quelleMerken(ENKEL, { frames: 1, sr: 1, kanaele: 1, pfad: '/e.wav' }, falsch)), 'abgeleitet_von', JSON.stringify(falsch));
    }
    // an existing record: erster_pfad stays, the link is added when it was null, an existing link stays
    await a.quelleMerken(ENKEL, { frames: 1, sr: 1, kanaele: 1, pfad: '/erster.wav' });
    await a.quelleMerken(ENKEL, { frames: 1, sr: 1, kanaele: 1, pfad: '/zweiter.wav' }, { sha: SHA, art: 'stem', name: 'bass' });
    let q = await a.liesDatei(ENKEL, 'quelle.json');
    assert.equal(q.erster_pfad, '/erster.wav');
    assert.deepEqual(q.abgeleitet_von, { sha: SHA, art: 'stem', name: 'bass' });
    await a.quelleMerken(ENKEL, { frames: 1, sr: 1, kanaele: 1, pfad: '/dritter.wav' }, { sha: ANDERE, art: 'stem' });
    q = await a.liesDatei(ENKEL, 'quelle.json');
    assert.equal(q.abgeleitet_von.sha, SHA);
  });
});

test('a producer write that carries geerbt is refused with geerbt_gespeichert', async () => {
  await mitZugang(async (z) => {
    assert.equal(await code(z.schreibeErkannt({ ...umschlag('beats', beats(0, 1)), geerbt: ANDERE })), 'geerbt_gespeichert');
  });
});

test('fehlt counts inherited kinds as present; zusammenfassung lists them with geerbt', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 1)));
    await z.schreibeErkannt(tempo120());
    await z.schreibeErkannt(umschlag('onsets', [{ s: 1, staerke: 0.5 }]));
    await stemMitEltern(z, d);
    assert.deepEqual(await z.fehlt(STEM, ['beats', 'tempo', 'onsets', 'takte']), ['onsets', 'takte']);
    const s = await z.zusammenfassung(STEM);
    assert.deepEqual(Object.keys(s.arten).sort(), ['beats', 'tempo']);
    assert.equal(s.arten.beats.geerbt, SHA);
    assert.equal(s.arten.beats.eintraege, 2);
    assert.equal(s.quelle.abgeleitet_von.sha, SHA);
    assert.equal((await z.zusammenfassung(SHA)).arten.beats.geerbt, undefined);
  });
});

test('liesSync of a stem inherits like lies (the warp and key readers are synchronous)', async () => {
  await mitZugang(async (z, d) => {
    await z.schreibeErkannt(umschlag('beats', beats(0, 0.5, 1)));
    await z.schreibeKorrektur(SHA, 'beats', { bereich: [0.4, 0.6], eintraege: [beat(0.55)], grad: 'justiert', von: 'andreas' });
    await stemMitEltern(z, d);
    for (const art of ['beats', 'onsets', 'tempo']) assert.deepEqual(z.liesSync(STEM, art), await z.lies(STEM, art), art);
    assert.equal(z.liesSync(STEM, 'beats').geerbt, SHA);
    assert.equal(z.liesSync(STEM, 'onsets'), null, 'onsets are never inherited');
  });
});
