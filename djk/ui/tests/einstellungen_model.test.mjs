// Settings plan task 11: the pure model of the settings page (grouping, widget kinds, the pending bar, values sent), DOM free.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GRUPPEN_REIHE, abschnitte, balkenText, editorZiel, feldModell, quelleText, sendeWert, widgetArt, zeilenArt, antwortText,
} from '../public/einstellungen/model.js';

const e = (id, gruppe, typ, extra = {}) => ({
  id, gruppe, titel: id, hilfe: `help ${id}`, typ, vorgabe: null, speicher: { art: 'env', name: 'X' }, leser: ['seite'], wirkung: 'sofort', sicht: 'nutzer',
  wert: null, quelle: 'vorgabe', gesperrt: null, ausstehend: null, fehler: null, ...extra,
});

test('group order is the spec order and entwicklung is not part of it', () => {
  assert.deepEqual(GRUPPEN_REIHE, ['orte', 'bibliothek', 'audio', 'leistung', 'programme', 'controller', 'sendung', 'zugriff']);
});

test('abschnitte: sorted by group order, entries keep their order, empty groups vanish', () => {
  const l = [e('z.1', 'zugriff', 'text'), e('o.1', 'orte', 'ordner'), e('a.1', 'audio', 'senke'), e('o.2', 'orte', 'ordner')];
  const a = abschnitte(l, false);
  assert.deepEqual(a.map((x) => x.gruppe), ['orte', 'audio', 'zugriff']);
  assert.deepEqual(a[0].eintraege.map((x) => x.id), ['o.1', 'o.2']);
  assert.equal(typeof a[0].titel, 'string');
});

test('abschnitte: experte only when asked, intern and entwicklung never', () => {
  const l = [e('o.1', 'orte', 'ordner'), e('o.2', 'orte', 'ordner', { sicht: 'experte' }), e('o.3', 'orte', 'ordner', { sicht: 'intern' }), e('d.1', 'entwicklung', 'text')];
  assert.deepEqual(abschnitte(l, false).flatMap((x) => x.eintraege.map((y) => y.id)), ['o.1']);
  assert.deepEqual(abschnitte(l, true).flatMap((x) => x.eintraege.map((y) => y.id)), ['o.1', 'o.2']);
});

test('abschnitte: a group that holds only expert entries shows only with the switch', () => {
  const l = [e('l.1', 'leistung', 'ganzzahl', { sicht: 'experte' })];
  assert.deepEqual(abschnitte(l, false), []);
  assert.equal(abschnitte(l, true).length, 1);
});

test('widgetArt: one widget kind per typ', () => {
  const erwartet = { ordner: 'pfad', datei: 'pfad', programm: 'pfad', ganzzahl: 'zahl', zahl: 'zahl', schalter: 'schalter', auswahl: 'auswahl', text: 'text', geheim: 'geheim', senke: 'senke', headphones: 'headphones' };
  for (const [typ, art] of Object.entries(erwartet)) assert.equal(widgetArt(typ), art, typ);
});

test('zeilenArt: editor and abgeleitet and gesperrt come before the widget', () => {
  assert.equal(zeilenArt(e('a', 'orte', 'datei', { speicher: { art: 'editor', route: '/quellen' } })), 'editor');
  assert.equal(zeilenArt(e('a', 'orte', 'ordner', { speicher: { art: 'abgeleitet', von: 'orte.heim' } })), 'abgeleitet');
  assert.equal(zeilenArt(e('a', 'orte', 'ordner', { gesperrt: 'set by the environment' })), 'gesperrt');
  assert.equal(zeilenArt(e('a', 'orte', 'ordner')), 'pfad');
});

test('feldModell: a secret never carries its value, only whether one is set', () => {
  const m = feldModell(e('g', 'zugriff', 'geheim', { wert: '(set)', quelle: 'datei' }));
  assert.equal(m.wert, null);
  assert.equal(m.gesetzt, true);
  assert.ok(!JSON.stringify(m).includes('(set)'));
  assert.equal(feldModell(e('g', 'zugriff', 'geheim')).gesetzt, false);
});

test('feldModell: source text, path kind, switch state, choices, locked reason', () => {
  const p = feldModell(e('p', 'programme', 'programm', { wert: '/usr/bin/x', quelle: 'datei' }));
  assert.deepEqual([p.pfadArt, p.quelleText, p.zuruecksetzbar], ['programm', 'file', true]);
  assert.equal(feldModell(e('s', 'audio', 'schalter', { wert: '1' })).an, true);
  assert.equal(feldModell(e('s', 'audio', 'schalter', { wert: '0' })).an, false);
  assert.deepEqual(feldModell(e('a', 'audio', 'auswahl', { grenzen: { werte: ['aus'] } })).werte, ['aus']);
  const g = feldModell(e('o', 'orte', 'ordner', { wert: '/x', quelle: 'umgebung', gesperrt: 'set by the environment' }));
  assert.equal(g.gesperrt, 'set by the environment');
  assert.equal(g.zuruecksetzbar, false);
  assert.equal(g.quelleText, 'environment');
});

test('quelleText names the three sources', () => {
  assert.deepEqual(['vorgabe', 'datei', 'umgebung'].map(quelleText), ['default', 'file', 'environment']);
});

test('sendeWert: switch to 1/0, number to string, text as typed', () => {
  assert.equal(sendeWert(e('s', 'audio', 'schalter'), true), '1');
  assert.equal(sendeWert(e('s', 'audio', 'schalter'), false), '0');
  assert.equal(sendeWert(e('n', 'audio', 'ganzzahl'), ' 12 '), '12');
  assert.equal(sendeWert(e('t', 'audio', 'text'), 'a b'), 'a b');
});

test('balkenText: nothing pending, no bar', () => {
  assert.equal(balkenText({ neustart_seite: [], neustart_studio: [] }, false), null);
  assert.equal(balkenText(undefined, false), null);
});

test('balkenText: text names what restarts, music disables Apply with the reason', () => {
  const s = balkenText({ neustart_seite: ['a'], neustart_studio: [] }, false);
  assert.match(s.text, /page/);
  assert.doesNotMatch(s.text, /studio/);
  assert.deepEqual([s.aus, s.grund], [false, null]);
  const t = balkenText({ neustart_seite: [], neustart_studio: ['a', 'b'] }, false);
  assert.match(t.text, /studio/);
  assert.equal(t.anzahl, 2);
  const b = balkenText({ neustart_seite: ['a'], neustart_studio: ['b'] }, false);
  assert.match(b.text, /page and the studio/);
  const m = balkenText({ neustart_seite: [], neustart_studio: ['b'] }, true, 'music is playing: apply waits until it stops');
  assert.equal(m.aus, true);
  assert.equal(m.grund, 'music is playing: apply waits until it stops');
});

test('editorZiel: the broadcast editor has its page, others point to the studio page', () => {
  assert.equal(editorZiel('/sendung').href, '../sendung/index.html');
  assert.equal(editorZiel('/kopplung').href, '../index.html');
  assert.equal(typeof editorZiel('/hand').text, 'string');
});

test('editorZiel: a studio editor link names where to find it, never the vague "Edit in the studio page"', () => {
  for (const r of ['/quellen', '/plugins/pfade', '/geraete', '/kopplung', '/hand', '/unbekannt']) {
    const z = editorZiel(r);
    assert.match(z.text, /^Open in the studio/, r);
    assert.doesNotMatch(z.text, /Edit in the studio page/);
  }
  assert.match(editorZiel('/quellen').text, /Library/);
  assert.match(editorZiel('/plugins/pfade').text, /ADD PLUGIN FOLDER/);
  assert.match(editorZiel('/geraete').text, /INPUTS/);
  assert.match(editorZiel('/kopplung').text, /PAIR TABLET/);
  assert.match(editorZiel('/hand').text, /PAIR TABLET/);
});

test('abschnitte: the bausteine group is not listed again, the blocks section shows it', () => {
  const l = [e('a', 'orte', 'text', {}), e('b', 'bausteine', 'schalter', {})];
  assert.deepEqual(abschnitte(l, true).map((s) => s.gruppe), ['orte']);
  assert.ok(!GRUPPEN_REIHE.includes('bausteine'));
});

test('the page shows the building blocks after all setting groups and the guide first', async () => {
  const fs = await import('node:fs');
  const seite = fs.readFileSync(new URL('../public/einstellungen/index.html', import.meta.url), 'utf8');
  assert.ok(seite.indexOf('id="einst-abschnitte"') < seite.indexOf('id="einst-bausteine"'));
  assert.ok(seite.indexOf('id="einst-fuehrung"') < seite.indexOf('id="einst-abschnitte"'));
});

test('antwortText prefers the server text, adds the detail, falls back to the status', () => {
  assert.equal(antwortText({ text: 'music is playing', detail: 'x' }, 409), 'music is playing: x');
  assert.equal(antwortText({ text: 'bad' }, 400), 'bad');
  assert.match(antwortText(null, 0), /connection/);
  assert.match(antwortText(null, 500), /500/);
});

test('the studio header links to the settings page and the page keeps a marked place for the building blocks', async () => {
  const fs = await import('node:fs');
  const kopf = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(kopf, /<a id="einstellungen-knopf" class="kopplung-knopf tb" href="einstellungen\/index\.html"[^>]*>SETTINGS<\/a>/);
  const seite = fs.readFileSync(new URL('../public/einstellungen/index.html', import.meta.url), 'utf8');
  assert.match(seite, /BUILDING BLOCKS[\s\S]*<section id="einst-bausteine"/);
});

test('feldModell: an unset text value is an empty box with the default as placeholder; an editor row has no source badge', () => {
  const m = feldModell(e('p', 'orte', 'ordner', { wert: '{HOME}/x', vorgabe: '{HOME}/x', quelle: 'vorgabe' }));
  assert.deepEqual([m.feldWert, m.platzhalter, m.zeigeQuelle], ['', '{HOME}/x', true]);
  // the server resolves the placeholders for this instance: the grey text and the reset hint show that
  const r = feldModell(e('p', 'orte', 'ordner', { wert: '{HOME}/x', vorgabe: '{HOME}/x', vorgabe_anzeige: '/h/x', quelle: 'vorgabe' }));
  assert.deepEqual([r.feldWert, r.platzhalter, r.vorgabe], ['', '/h/x', '/h/x']);
  const f = feldModell(e('p', 'orte', 'ordner', { wert: '/a', vorgabe: '{HOME}/x', quelle: 'datei' }));
  assert.deepEqual([f.feldWert, f.platzhalter], ['/a', '/a']);
  assert.equal(feldModell(e('q', 'orte', 'datei', { speicher: { art: 'editor', route: '/quellen' } })).zeigeQuelle, false);
  assert.equal(feldModell(e('g', 'zugriff', 'geheim', { wert: '(set)', quelle: 'datei' })).platzhalter, '');
});
