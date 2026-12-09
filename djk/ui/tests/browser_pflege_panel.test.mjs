// Library health panel (library plan task 21): the counts per class, the paths as the report gives them (already cut to the root name), HIDE and SHOW
// of the duplicates through POST /vorbereitung/ausblenden, the reload of the track list afterwards, and the absence of any move or tag-write button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiereDom } from './support/dom_mock.mjs';
import { klassenZeilen, gruppenZustand, baueFlegePanel } from '../public/browser/pflege_panel.js';
import { baueVorbereitungZeile } from '../public/browser/vorbereitung_line.js';

const M = (n) => String(n).repeat(16);   // a material id
const mitglied = (n, pfad, extra = {}) => ({
  sha: M(n) + 'f'.repeat(48), mid: M(n), titel: `Song ${n}`, pfade: [pfad], erreichbar: true, kbit_s: 320, behalten: false, ...extra,
});
const BERICHT = {
  ok: true, tracks: 1200,
  zahlen: { gleiche_datei: 2, gleicher_klang: 2, fassungen: 3, kaputt: 1, ohne_angaben: 9, unerreichbar: 4, ausgeschlossen: 7 },
  gleiche_datei: { inhalte: 2, baumpaare: [], einzeln: [] },
  gleicher_klang: {
    gruppen: 2, dateien: 5,
    liste: [
      {
        klang: 'k1', behalten: M(1),
        mitglieder: [mitglied(1, 'Music/House/a.flac', { behalten: true }), mitglied(2, 'Backup/a.mp3'), mitglied(3, 'Music/old/a.mp3')],
      },
      { klang: 'k2', behalten: M(4), mitglieder: [mitglied(4, 'Music/b.flac', { behalten: true }), mitglied(5, 'Backup/b.mp3')] },
    ],
  },
  fassungen: { werke: 3, werke_mit_mehreren_objekten: 3, liste: [] },
  kaputt: { anzahl: 1, liste: [{ sha: 'e'.repeat(64), mid: M('e'), stufe: 'pruefen', grund: 'format', titel: 'Broken', pfad: 'Music/x.mp3' }] },
  ohne_angaben: { tracks: 9, titel: 1, kuenstler: 5, bpm: 6, camelot: 6, bpm_aus_analyse: 2, camelot_aus_analyse: 2, liste: [] },
  unerreichbar: { tracks: 4, orte: 4, nur_fremder_host: 0, liste: [] },
  ausgeschlossen: { quelle: 'regeln', anzahl: 7, gruende: {}, liste: [] },
};
const finde = (e, pr) => (pr(e) ? e : (e.kinder ?? []).map((k) => finde(k, pr)).find(Boolean));
const alle = (e, pr, aus = []) => { if (pr(e)) aus.push(e); (e.kinder ?? []).forEach((k) => alle(k, pr, aus)); return aus; };
const taste = (w, text) => finde(w, (e) => e.textContent === text && e.ereignisse?.click);
const texte = (w) => alle(w, (e) => typeof e.textContent === 'string' && e.textContent !== '' && !(e.kinder ?? []).length).map((e) => e.textContent);
const klick = async (b) => { await b.ereignisse.click[0]({ stopPropagation() {} }); await new Promise((r) => setTimeout(r, 5)); };
const ok = (j) => ({ status: 200, j });
function wirt(pflege, extra = {}) {
  const w = { posts: [], gets: [], meldungen: [] };
  w.holeGet = async (url) => { w.gets.push(url); return url.startsWith('/vorbereitung/pflege') ? (typeof pflege === 'function' ? pflege() : pflege) : ok({}); };
  w.holeJson = async (url, body) => {
    w.posts.push([url, body]);
    return extra.post ? extra.post(url, body) : ok({ ok: true });
  };
  w.melde = (text, fehler) => w.meldungen.push([text, fehler]);
  return w;
}
const mitDom = (fn) => async () => { const rueck = installiereDom(); try { await fn(); } finally { rueck(); } };

test('klassenZeilen: one row per class with its count, in a fixed order, a missing count is zero', () => {
  const z = klassenZeilen(BERICHT);
  assert.deepEqual(z.map((r) => r.id), ['gleicher_klang', 'gleiche_datei', 'fassungen', 'kaputt', 'ohne_angaben', 'unerreichbar', 'ausgeschlossen']);
  assert.deepEqual(z.map((r) => r.anzahl), [2, 2, 3, 1, 9, 4, 7]);
  assert.ok(z.every((r) => typeof r.titel === 'string' && r.titel.length > 3));
  assert.deepEqual(klassenZeilen({ zahlen: {} }).map((r) => r.anzahl), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(klassenZeilen(null).length, 7);
});

test('gruppenZustand: the extra copies are the members that are not kept; hidden means every one of them is on the list', () => {
  const g = BERICHT.gleicher_klang.liste[0];
  assert.deepEqual(gruppenZustand(g, []), { ids: [M(2), M(3)], eingefaltet: 0, versteckt: false, teils: false });
  assert.deepEqual(gruppenZustand(g, [M(2)]), { ids: [M(2), M(3)], eingefaltet: 0, versteckt: false, teils: true });
  assert.deepEqual(gruppenZustand(g, [M(2), M(3), M(9)]), { ids: [M(2), M(3)], eingefaltet: 0, versteckt: true, teils: false });
  assert.deepEqual(gruppenZustand({ mitglieder: [] }, []), { ids: [], eingefaltet: 0, versteckt: false, teils: false });
});

test('gruppenZustand: a copy the server marks wirkt false (same catalog row as the kept file) is not offered for hiding, only counted', () => {
  const g = { mitglieder: [mitglied(1, 'a', { behalten: true }), mitglied(2, 'b', { wirkt: false }), mitglied(3, 'c', { wirkt: true })] };
  assert.deepEqual(gruppenZustand(g, []), { ids: [M(3)], eingefaltet: 1, versteckt: false, teils: false });
  const nur = { mitglieder: [mitglied(1, 'a', { behalten: true }), mitglied(2, 'b', { wirkt: false })] };
  assert.deepEqual(gruppenZustand(nur, []), { ids: [], eingefaltet: 1, versteckt: false, teils: false });
});

test('the panel is closed until opened; it reads the report once per opening and shows the counts', mitDom(async () => {
  const w = wirt(ok({ ...BERICHT, ausgeblendet: [] }));
  const p = baueFlegePanel(w, { ohneDom: true });
  assert.equal(p.wurzel.hidden, true);
  assert.equal(w.gets.length, 0, 'nothing is read before it is opened');
  await p.schalte();
  assert.equal(p.wurzel.hidden, false);
  assert.deepEqual(w.gets, ['/vorbereitung/pflege?max=50']);
  const t = texte(p.wurzel).join(' | ');
  const erwartet = ['Library health', '1,200 tracks', 'Same audio, different files', 'Versions', 'Broken files', 'Missing details', 'Unreachable', 'Excluded'];
  for (const s of erwartet) assert.match(t, new RegExp(s));
  await p.schalte();
  assert.equal(p.wurzel.hidden, true, 'a second click closes it');
}));

test('an unavailable report is said in words and keeps the panel usable', mitDom(async () => {
  const w = wirt({ status: 503, j: { ok: false, text: 'the library care report could not be made' } });
  const p = baueFlegePanel(w, { ohneDom: true });
  await p.schalte();
  assert.equal(p.wurzel.hidden, false);
  assert.match(texte(p.wurzel).join(' '), /could not be made/);
  assert.equal(taste(p.wurzel, 'HIDE COPIES'), undefined);
}));

test('the duplicate groups list the paths as given and HIDE COPIES posts the extra copies, then the list reloads', mitDom(async () => {
  let b = { ...BERICHT, ausgeblendet: [] };
  let neu = 0;
  const w = wirt(() => ok(b));
  const p = baueFlegePanel(w, { ohneDom: true, nachAenderung: async () => { neu++; } });
  await p.schalte();
  await klick(taste(p.wurzel, 'OPEN'));   // the first class row with a list: duplicates
  const t = texte(p.wurzel).join(' | ');
  assert.match(t, /Music\/House\/a\.flac/);
  assert.match(t, /Backup\/a\.mp3/);
  assert.doesNotMatch(t, /\/home\/|\/mnt\//, 'the page never shows a folder above a root');
  const knoepfe = alle(p.wurzel, (e) => e.textContent === 'HIDE COPIES' && e.ereignisse?.click);
  assert.equal(knoepfe.length, 2, 'one per group');
  b = { ...BERICHT, ausgeblendet: [M(2), M(3)] };
  await klick(knoepfe[0]);
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/ausblenden', { material_ids: [M(2), M(3)], an: true }]);
  assert.equal(neu, 1, 'the track list of the browser is read again');
  assert.equal(w.gets.length, 2, 'the report is read again for the new state');
  assert.equal(alle(p.wurzel, (e) => e.textContent === 'SHOW COPIES' && e.ereignisse?.click).length, 1, 'the hidden group offers SHOW COPIES');
  assert.equal(alle(p.wurzel, (e) => e.textContent === 'HIDE COPIES' && e.ereignisse?.click).length, 1);
  await klick(taste(p.wurzel, 'SHOW COPIES'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/ausblenden', { material_ids: [M(2), M(3)], an: false }]);
  assert.equal(neu, 2);
}));

test('SHOW ALL appears while something is hidden and restores every id', mitDom(async () => {
  const w = wirt(ok({ ...BERICHT, ausgeblendet: [M(2), M(7)] }));
  const p = baueFlegePanel(w, { ohneDom: true });
  await p.schalte();
  assert.match(texte(p.wurzel).join(' | '), /2 hidden tracks/);
  await klick(taste(p.wurzel, 'SHOW ALL'));
  assert.deepEqual(w.posts.pop(), ['/vorbereitung/ausblenden', { material_ids: [M(2), M(7)], an: false }]);
  const leer = wirt(ok({ ...BERICHT, ausgeblendet: [] }));
  const q = baueFlegePanel(leer, { ohneDom: true });
  await q.schalte();
  assert.equal(taste(q.wurzel, 'SHOW ALL'), undefined);
}));

test('a refused post shows its text; there is no button that moves files or writes tags', mitDom(async () => {
  const w = wirt(ok({ ...BERICHT, ausgeblendet: [] }), { post: async () => ({ status: 400, j: { ok: false, text: 'material_ids is wrong' } }) });
  const p = baueFlegePanel(w, { ohneDom: true });
  await p.schalte();
  await klick(taste(p.wurzel, 'OPEN'));
  await klick(alle(p.wurzel, (e) => e.textContent === 'HIDE COPIES' && e.ereignisse?.click)[0]);
  assert.deepEqual(w.meldungen.pop(), ['material_ids is wrong', true]);
  const knoepfe = alle(p.wurzel, (e) => e.ereignisse?.click).map((e) => e.textContent).join(' | ');
  assert.doesNotMatch(knoepfe, /QUARANTINE|MOVE|TAG|WRITE|DELETE/i);
}));

test('the preparation line opens the panel from a LIBRARY HEALTH button and hands the reload on', mitDom(async () => {
  const w = wirt(ok({ ...BERICHT, ausgeblendet: [] }));
  w.holeGet = async (url) => (url.startsWith('/vorbereitung/pflege')
    ? ok({ ...BERICHT, ausgeblendet: [] })
    : ok({ ok: true, laeuft: false, auftrag: { offen: 1, laeuft: 0, fertig: 1, fehler: 0 }, pause: false, timer: {} }));
  let neu = 0;
  const v = baueVorbereitungZeile(w, { ohneDom: true, plane: () => 0, nachAusblenden: async () => { neu++; } });
  await v.lade();
  assert.equal(taste(v.wurzel, 'LIBRARY HEALTH').title.length > 10, true);
  await klick(taste(v.wurzel, 'LIBRARY HEALTH'));
  assert.match(texte(v.wurzel).join(' | '), /Library health/);
  await klick(taste(v.wurzel, 'OPEN'));
  await klick(alle(v.wurzel, (e) => e.textContent === 'HIDE COPIES' && e.ereignisse?.click)[0]);
  assert.equal(neu, 1);
  await klick(taste(v.wurzel, 'LIBRARY HEALTH'));
  assert.equal(alle(v.wurzel, (e) => e.className === 'b-bib-pflege' && !e.hidden).length, 0, 'closed again');
}));

// The real library: the copies of a recording are mostly files of the same work, and the browser lists a work once. There HIDE COPIES would
// change nothing, so the panel says so in words and offers no button for that group.
test('a group whose copies share the work of the kept file says "same work, one row" and has no HIDE COPIES button', mitDom(async () => {
  const b = { ...BERICHT, ausgeblendet: [], gleicher_klang: { gruppen: 2, dateien: 5, liste: [
    { klang: 'k1', behalten: M(1), mitglieder: [mitglied(1, 'Music/a.flac', { behalten: true }), mitglied(2, 'Backup/a.mp3', { wirkt: false })] },
    { klang: 'k2', behalten: M(4), mitglieder: [mitglied(4, 'Music/b.flac', { behalten: true }), mitglied(5, 'Backup/b.mp3', { wirkt: true })] },
  ] } };
  const p = baueFlegePanel(wirt(() => ok(b)), { ohneDom: true });
  await p.schalte();
  await klick(taste(p.wurzel, 'OPEN'));
  assert.equal(alle(p.wurzel, (e) => e.textContent === 'HIDE COPIES' && e.ereignisse?.click).length, 1, 'only the group with a row of its own');
  const t = texte(p.wurzel).join(' | ');
  assert.match(t, /same work, one row/i);
  assert.match(t, /Backup\/a\.mp3 .*same row/, 'the copy is labelled');
  assert.doesNotMatch(t, /Take the extra copies out/);
}));
