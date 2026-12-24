// The headphone choice on the settings page and on the first-start screen: the pair the speakers play on and a device the start would refuse cannot
// be chosen, and the list follows the chosen audio output. A small fake document, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueSeite } from '../public/einstellungen/einstellungen.js';
import { baueFuehrung } from '../public/einstellungen/erststart.js';
import { headphoneChoices } from '../public/einstellungen/model.js';
import { neu, setzeHeadphones, setzeSenke } from '../public/einstellungen/erststart_model.js';

const OUTPUTS = [{ name: 'card', titel: 'card', standard: true }, { name: 'other', titel: 'other', standard: false }, { name: 'cypher_stumm', titel: 'Silent', standard: false }];
const PHONES = [{ name: 'card', titel: 'Card, outputs 1 and 2' }, { name: 'card:rear', titel: 'Card, outputs 3 and 4' }, { name: 'other', titel: 'Other' },
  { name: 'twin', titel: 'Twin (cannot be used: two outputs have this name)', unusable: 'two outputs have this name' }];
const closed = (choices) => choices.filter((k) => k.disabled).map((k) => k.name);

test('choices: the pair of the chosen audio output, else of the system default, and unusable devices cannot be chosen', () => {
  assert.deepEqual(closed(headphoneChoices(PHONES, OUTPUTS, null)), ['card', 'twin']);
  assert.deepEqual(closed(headphoneChoices(PHONES, OUTPUTS, 'other')), ['other', 'twin']);
  assert.deepEqual(closed(headphoneChoices(PHONES, OUTPUTS, 'cypher_stumm')), ['twin']);
  assert.equal(headphoneChoices(PHONES, OUTPUTS, null)[0].titel, 'Card, outputs 1 and 2 (the audio output plays here)');
});

test('first start: choosing the output the headphones are on puts the headphones back to automatic', () => {
  const s = setzeHeadphones(setzeSenke(neu(), 'card'), 'other');
  assert.equal(setzeSenke(s, 'other').headphones, '');
  assert.equal(setzeSenke(s, 'cypher_stumm').headphones, 'other');
});

// ---- a fake document ----
function element(tag) {
  const e = {
    tag, className: '', value: '', checked: false, disabled: false, dataset: {}, attribute: {}, ereignisse: {}, kinder: [], eltern: null, eigen: '',
    get textContent() { return this.eigen + this.kinder.map((k) => k.textContent).join(''); },
    set textContent(t) { this.eigen = String(t); this.kinder = []; },
    append(...k) { for (const x of k) { x.eltern = this; this.kinder.push(x); } },
    replaceChildren(...k) { this.kinder = []; this.append(...k); },
    replaceWith(neu) { const i = this.eltern.kinder.indexOf(this); neu.eltern = this.eltern; this.eltern.kinder[i] = neu; },
    setAttribute(k, v) { this.attribute[k] = String(v); },
    addEventListener(n, f) { (this.ereignisse[n] ??= []).push(f); },
  };
  return e;
}
const alle = (e, passt) => [...(passt(e) ? [e] : []), ...e.kinder.flatMap((k) => alle(k, passt))];
const tick = () => new Promise((f) => setImmediate(f));

test('settings page: the headphone list closes the speakers\' pair and follows the audio output', async () => {
  let master = null;
  const eintrag = (id, typ, titel, wert) => ({ id, gruppe: 'audio', titel, hilfe: '', typ, wert, vorgabe: null, quelle: wert === null ? 'vorgabe' : 'datei', sicht: 'nutzer', wirkung: 'neustart_studio' });
  const liste = () => [eintrag('audio.master', 'senke', 'Audio output', master), eintrag('audio.cue', 'headphones', 'Headphones', null)];
  const api = {
    get: async (p) => ({ code: 200, j: p === '/einstellungen/senken' ? { senken: OUTPUTS, headphones: PHONES } : { eintraege: liste(), ausstehend: { neustart_seite: [], neustart_studio: [] } } }),
    put: async (_p, b) => { master = b.wert; return { code: 200, j: { ok: true } }; },
    post: async () => ({ code: 200, j: { ok: true } }),
  };
  const wurzel = { abschnitte: element('div'), balken: element('div'), meldung: element('p'), experte: element('input') };
  const seite = baueSeite({ doc: { createElement: element }, wurzel, api, speicher: { lies: () => false, schreibe() {} } });
  await seite.lade();
  const auswahl = (titel) => alle(wurzel.abschnitte, (e) => e.tag === 'select' && e.attribute['aria-label'] === titel)[0];
  const zu = () => auswahl('Headphones').kinder.filter((o) => o.disabled).map((o) => o.value);
  assert.deepEqual(zu(), ['card', 'twin']);
  const ausgang = auswahl('Audio output');
  ausgang.value = 'other';
  for (const f of ausgang.ereignisse.change) await f({ target: ausgang });
  await tick();
  assert.deepEqual(zu(), ['other', 'twin']);
});

test('first start: the headphone radios close the pair of the chosen output and follow a new choice', async () => {
  const api = {
    get: async (p) => ({ code: 200, j: p === '/einstellungen/senken' ? { senken: OUTPUTS, headphones: PHONES } : p === '/einstellungen/erststart' ? { heim: '/h', testinstanz: false } : {} }),
    put: async () => ({ code: 200, j: { ok: true } }), post: async () => ({ code: 200, j: { ok: true } }),
  };
  const wurzel = element('div');
  const f = baueFuehrung({ doc: { createElement: element }, wurzel, api, waehle: async () => '/m', fertig() {} });
  await f.start();
  const klick = async (rolle) => { const k = alle(wurzel, (e) => e.attribute['data-rolle'] === rolle)[0]; for (const g of k.ereignisse.click) await g({}); };
  await klick('musik-waehlen');
  await klick('weiter');
  const radios = (name) => alle(wurzel, (e) => e.tag === 'input' && e.name === name);
  const zu = () => radios('headphones').filter((r) => r.disabled).map((r) => r.value);
  assert.deepEqual(zu(), ['card', 'twin']);
  radios('headphones').find((r) => r.value === 'other').ereignisse.change[0]();
  radios('senke').find((r) => r.value === 'other').ereignisse.change[0]();
  assert.deepEqual(zu(), ['other', 'twin']);
  assert.equal(f.zustand().headphones, '');
  assert.deepEqual(radios('headphones').filter((r) => r.checked).map((r) => r.value), ['']);
});
