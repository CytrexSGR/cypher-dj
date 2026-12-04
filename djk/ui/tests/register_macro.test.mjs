// Controller macros in the learn window (page side): the rows of a place, the knob name, invalid target rows, Save and Delete bodies, the module name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueMakros, makroAnsicht, makroKacheln, makroKoerper, makroZiele, speichereMakro, loescheMakro, zielGueltig } from '../public/register_macro.js';
import { modulVon, baueKacheln, naechsteFreie, kachelZaehler } from '../public/register_view.js';

const lern = {
  makros: [
    { ziel: 'steuermakro/2', platz: 2, kanal: 1, nr: 99, ziele: [{ ziel: 'deck/1/send/1', von: -60, bis: -6 }] },
    { ziel: 'steuermakro/1', platz: 2, kanal: 1, nr: 33, name: 'Filter and send', ziele: [{ ziel: 'deck/1/filter', von: 0, bis: 0.8 }, { ziel: 'deck/1/send/1', von: -60, bis: -6 }] },
    { ziel: 'steuermakro/3', platz: 4, kanal: 1, nr: 5, name: 'Other place', ziele: [{ ziel: 'deck/2/filter', von: 1, bis: 0 }] },
  ],
};
const knoepfe = [{ name: 'Enc 5', kanal: 1, nr: 33 }, { name: 'Enc 6', kanal: 1, nr: 34 }];

test('makroAnsicht: the macros of place 2 in macro order, with name, knob name and labelled targets', () => {
  const a = makroAnsicht(lern, [], { platz: 2, knoepfe });
  assert.equal(a.length, 2);
  assert.deepEqual(a.map((x) => x.ziel), ['steuermakro/1', 'steuermakro/2']);
  assert.equal(a[0].name, 'Filter and send');
  assert.equal(a[0].knopf, 'Enc 5');
  assert.deepEqual(a[0].ziele.map((z) => z.label), ['Filter', 'Send 1']);
  assert.equal(a[0].gueltig, true);
  assert.equal(a[1].name, 'Macro 2', 'a macro without a name');
  assert.equal(a[1].knopf, 'CC 99 · ch 1', 'a control that is not in the layout');
});
test('W24 U5 makroAnsicht: an unknown control on channel 0 reads "CC n · ch any", as the register view does', () => {
  const a = makroAnsicht({ makros: [{ ziel: 'steuermakro/1', platz: 2, kanal: 0, nr: 77, ziele: [{ ziel: 'deck/1/filter', von: 0, bis: 1 }] }] }, [], { platz: 2, knoepfe });
  assert.equal(a[0].knopf, 'CC 77 · ch any');
});
test('makroAnsicht: an inverted range is valid, von equal to bis is marked invalid', () => {
  const a = makroAnsicht(lern, [], { platz: 4, knoepfe });
  assert.equal(a[0].ziele[0].gueltig, true);
  const b = makroAnsicht({ makros: [{ ziel: 'steuermakro/1', platz: 2, kanal: 1, nr: 33, ziele: [{ ziel: 'deck/1/filter', von: 0.5, bis: 0.5 }] }] }, [], { platz: 2, knoepfe });
  assert.equal(b[0].ziele[0].gueltig, false);
  assert.equal(b[0].gueltig, false);
  assert.equal(zielGueltig({ pfad: '', von: 0, bis: 1 }), false);
  assert.equal(zielGueltig({ pfad: 'deck/1/filter', von: NaN, bis: 1 }), false);
});
test('makroAnsicht: no macros and an old page server without the field give no rows', () => {
  assert.deepEqual(makroAnsicht({}, [], { platz: 2 }), []);
  assert.deepEqual(makroAnsicht(null, [], { platz: 2 }), []);
});
test('makroZiele: continuous core rows only, none the project owns, no alias, no page target', () => {
  const z = [{ pfad: 'deck/1/filter' }, { pfad: 'deck/1/pfl', art: 'schalter' }, { pfad: 'spur/1/fader' }, { pfad: 'rack/1/m1' }, { pfad: 'erz/5/bk/3' }, { pfad: 'modul/A/blend/drums' }, { pfad: 'master/fader' }];
  assert.deepEqual(makroZiele(z), ['deck/1/filter', 'master/fader']);
});
test('makroKoerper and Save: the body has the shape of POST /lernen/makro', async () => {
  const e = { ziel: 'steuermakro/1', name: ' Sweep ', platz: 2, kanal: 1, nr: 33, ziele: [{ pfad: ' deck/1/filter ', von: 0, bis: 0.8 }, { pfad: 'deck/1/send/1', von: -60, bis: -6 }] };
  const soll = { ziel: 'steuermakro/1', platz: 2, kanal: 1, nr: 33, name: 'Sweep', ziele: [{ pfad: 'deck/1/filter', von: 0, bis: 0.8 }, { pfad: 'deck/1/send/1', von: -60, bis: -6 }] };
  assert.deepEqual(makroKoerper(e), soll);
  const { ziel: _z, ...neu } = e;
  assert.equal('ziel' in makroKoerper(neu), false, 'a new macro lets the server pick the number');
  const gesehen = [];
  const hole = async (pfad, o) => { gesehen.push([pfad, o.method, JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({ ok: true, ziel: 'steuermakro/1' }) }; };
  const r = await speichereMakro(e, { fetch: hole });
  assert.deepEqual(gesehen, [['/lernen/makro', 'POST', soll]]);
  assert.deepEqual([r.ok, r.ziel], [true, 'steuermakro/1']);
});
test('Save shows the text of a refusal; Delete posts the path', async () => {
  const nein = async () => ({ ok: false, status: 400, json: async () => ({ fehler: 'argument_ungueltig', text: 'ziele: deck/1/pfl: a switch cannot be scaled' }) });
  const r = await speichereMakro({ platz: 2, kanal: 1, nr: 33, ziele: [] }, { fetch: nein });
  assert.equal(r.ok, false);
  assert.match(r.text, /switch/);
  const weg = []; 
  const hole = async (pfad, o) => { weg.push([pfad, JSON.parse(o.body)]); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  assert.equal((await loescheMakro('steuermakro/1', { fetch: hole })).ok, true);
  assert.deepEqual(weg, [['/lernen/loeschen', { pfad: 'steuermakro/1' }]]);
  const tot = async () => { throw new Error('down'); };
  assert.match((await loescheMakro('steuermakro/1', { fetch: tot })).text, /did not answer/);
});
test('modulVon: steuermakro/<n> is the controller macro module', () => {
  assert.deepEqual(modulVon('steuermakro/1'), { id: 'steuermakro', name: 'Controller macros' });
});

// ---- DOM
function el(tag) {
  const e = { tag, kinder: [], klassen: new Set(), attr: {}, ev: {}, textContent: '', value: '',
    classList: { add: (c) => e.klassen.add(c), toggle: (c, an) => { if (an) e.klassen.add(c); else e.klassen.delete(c); } },
    append(...k) { e.kinder.push(...k); }, replaceChildren(...k) { e.kinder = k; }, setAttribute(n, v) { e.attr[n] = String(v); },
    addEventListener(n, f) { (e.ev[n] ??= []).push(f); },
    alle(aus = []) { aus.push(e); for (const k of e.kinder) k.alle?.(aus); return aus; } };
  return e;
}
const mitDom = async (f) => { const dok = globalThis.document; globalThis.document = { createElement: el }; try { return await f(); } finally { globalThis.document = dok; } };
const knopf = (w, t) => w.alle().find((x) => x.tag === 'button' && x.textContent === t);

test('baueMakros: a card per macro plus a new one; SAVE of a draft with equal values does not post, an edited one does; DELETE posts the path', () => mitDom(async () => {
  const wurzel = el('div'), gesendet = [], texte = [], fragen = [];
  let antwort = false;
  const opt = { platz: 2, knoepfe, ziele: ['deck/1/filter'], speichere: async (e) => { gesendet.push(makroKoerper(e)); return { ok: true, text: 'Saved' }; },
    loesche: async (p) => { gesendet.push(p); return { ok: true, text: 'Deleted' }; }, zeigeText: (t) => texte.push(t),
    bestaetige: async (t) => { fragen.push(t); return antwort; } };
  baueMakros(wurzel, makroAnsicht(lern, [], opt), opt);
  const karten = wurzel.alle().filter((x) => x.attr['data-makro']);
  assert.deepEqual(karten.map((k) => k.attr['data-makro']), ['steuermakro/1', 'steuermakro/2', 'neu:2']);
  const k1 = karten[0], felder = k1.alle().filter((x) => x.tag === 'input');
  assert.equal(felder.filter((x) => x.klassen.has('reg-ziel')).length, 2);
  const von = felder.filter((x) => x.klassen.has('reg-makro-zahl'))[0];
  von.value = '0.8'; von.ev.input[0]();   // von = bis = 0.8 for the filter row
  knopf(k1, 'SAVE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gesendet, [], 'von equal to bis is not sent');
  assert.match(texte.at(-1), /two different values/);
  von.value = '0.1'; von.ev.input[0]();
  knopf(k1, 'SAVE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.equal(gesendet[0].ziel, 'steuermakro/1');
  assert.equal(gesendet[0].ziele[0].von, 0.1);
  knopf(karten[1], 'DELETE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fragen, ['Delete the macro Macro 2?']);
  assert.equal(gesendet.length, 1, 'a refused question deletes nothing');
  antwort = true;
  knopf(karten[1], 'DELETE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.equal(gesendet[1], 'steuermakro/2');
  assert.equal(knopf(karten[2], 'DELETE'), undefined, 'a new macro has nothing to delete');
}));

test("makroZiele: no 'stufe' row (a step control cannot be scaled) and no switch", () => {
  const z = [{ pfad: 'deck/1/filter', einheit: 'norm', art: 'regler' }, { pfad: 'deck/1/stufe', einheit: 'stufe', art: 'regler' }, { pfad: 'deck/1/pfl', einheit: 'schalter', art: 'schalter' }];
  assert.deepEqual(makroZiele(z), ['deck/1/filter']);
});
test('makroKacheln: the knob tile a macro lies on is occupied with the macro name; an entry stays, other places and other knobs are untouched', () => {
  const ks = [
    { schluessel: 'cc:33', name: 'Enc 5', typ: 'cc', kanal: 1, nr: 33, art: 'knob', zuweisbar: true, ziel: null, label: '', modul: '', modulId: '' },
    { schluessel: 'cc:34', name: 'Enc 6', typ: 'cc', kanal: 1, nr: 34, art: 'knob', zuweisbar: true, ziel: null, label: '', modul: '', modulId: '' },
    { schluessel: 'cc:5', name: 'Enc 7', typ: 'cc', kanal: 1, nr: 5, art: 'knob', zuweisbar: true, ziel: 'deck/2/filter', label: 'Filter', modul: 'Deck 2', modulId: 'deck/2' },
  ];
  const r = makroKacheln(ks, lern.makros, 2);
  assert.equal(r[0].makro, 'steuermakro/1');
  assert.equal(r[0].ziel, 'steuermakro/1');
  assert.equal(r[0].label, 'Filter and send');
  assert.equal(r[0].modul, 'Controller macros');
  assert.equal(r[1].ziel, null, 'a knob without a macro stays free');
  assert.equal(r[2].makro, undefined, 'the macro of place 4 does not touch place 2');
  assert.equal(r[2].ziel, 'deck/2/filter');
  assert.equal(kachelZaehler(r).frei, 1);
  assert.equal(naechsteFreie(r, r[2])?.schluessel, 'cc:34');
});
test('baueKacheln: a macro tile has no CHANGE or REMOVE and a click opens the macro', () => mitDom(async () => {
  const ks = makroKacheln([{ schluessel: 'cc:33', name: 'Enc 5', typ: 'cc', kanal: 1, nr: 33, art: 'knob', zeile: 1, spalte: 1, zuweisbar: true, ziel: null, label: '', modul: '', modulId: '' }], lern.makros, 2);
  const wurzel = el('div'), offen = [], oeffne = [], weg = [];
  baueKacheln(wurzel, ks, { oeffne: (k) => oeffne.push(k), entferne: (k) => weg.push(k), oeffneMakro: (z) => offen.push(z) });
  const t = wurzel.alle().find((x) => x.attr['data-kachel'] === 'cc:33');
  assert.ok(t.klassen.has('belegt') && t.klassen.has('makro'));
  assert.equal(knopf(t, 'REMOVE'), undefined);
  assert.equal(knopf(t, 'CHANGE'), undefined);
  t.ev.click[0]();
  assert.deepEqual([offen, oeffne, weg], [['steuermakro/1'], [], []]);
}));
test('baueMakros: the new macro takes the first knob without an entry or macro; a knob in use cannot be picked; no free knob needs a pick', () => mitDom(async () => {
  const mk = (knoepfe) => { const w = el('div'); baueMakros(w, [], { platz: 2, knoepfe, ziele: [] }); return w.alle().find((x) => x.attr['data-makro'] === 'neu:2'); };
  const wahl = (k) => k.alle().find((x) => x.tag === 'select');
  const k1 = mk([{ name: 'A', kanal: 1, nr: 1, ziel: 'deck/1/filter' }, { name: 'B', kanal: 1, nr: 2, ziel: 'steuermakro/1', makro: 'steuermakro/1' }, { name: 'C', kanal: 1, nr: 3, ziel: null }]);
  assert.equal(wahl(k1).value, '1:3');
  const opts = wahl(k1).alle().filter((x) => x.tag === 'option');
  assert.deepEqual(opts.map((o) => o.attr.disabled !== undefined), [true, true, false]);
  assert.match(opts[1].textContent, /Filter|in use/);
  const k2 = mk([{ name: 'A', kanal: 1, nr: 1, ziel: 'deck/1/filter' }]);
  assert.equal(wahl(k2).value, '');
  const texte = [];
  const w = el('div'); baueMakros(w, [], { platz: 2, knoepfe: [{ name: 'A', kanal: 1, nr: 1, ziel: 'x/y' }], ziele: [], zeigeText: (t) => texte.push(t), speichere: async () => { texte.push('posted'); return { ok: true }; } });
  const neu = w.alle().find((x) => x.attr['data-makro'] === 'neu:2');
  const p = neu.alle().find((x) => x.klassen.has('reg-ziel')); p.value = 'deck/1/filter'; p.ev.input[0]();
  const v = neu.alle().filter((x) => x.klassen.has('reg-makro-zahl'))[1]; v.value = '0.5'; v.ev.input[0]();
  knopf(neu, 'SAVE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(texte, ['Pick a knob that carries no entry']);
}));

test('baueMakros: a draft whose knob was taken since the last redraw cannot be saved over the new entry', () => mitDom(async () => {
  const texte = [];
  const opt = (knoepfe) => ({ platz: 2, knoepfe, ziele: [], zeigeText: (t) => texte.push(t), speichere: async () => { texte.push('posted'); return { ok: true }; } });
  const neuKarte = (w) => w.alle().find((x) => x.attr['data-makro'] === 'neu:2');
  const w1 = el('div'); baueMakros(w1, [], opt([{ name: 'C', kanal: 1, nr: 3, ziel: null }]));
  const n1 = neuKarte(w1);
  const nm = n1.alle().find((x) => x.klassen.has('reg-makro-name')); nm.value = 'Mine'; nm.ev.input[0]();   // the draft is kept now
  const w2 = el('div'); baueMakros(w2, [], opt([{ name: 'C', kanal: 1, nr: 3, ziel: 'deck/1/filter' }]));   // the tile got an entry meanwhile
  const n2 = neuKarte(w2);
  const p = n2.alle().find((x) => x.klassen.has('reg-ziel')); p.value = 'deck/1/filter'; p.ev.input[0]();
  const v = n2.alle().filter((x) => x.klassen.has('reg-makro-zahl'))[1]; v.value = '0.5'; v.ev.input[0]();
  knopf(n2, 'SAVE').ev.click[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(texte, ['Pick a knob that carries no entry']);
}));
