// CONTROLLERS tab, controller macros: one knob of a controller place drives up to eight core rows, each from a start to an end value (an end below the
// start inverts the control). The block under the tiles of a device with a layout lists the macros of its place and edits them.
// Data: `lern.makros` of GET /lernen ({ziel, platz, kanal, nr, name, ziele: [{ziel, von, bis}]}); save = POST /lernen/makro {platz, kanal, nr, name?, ziele:
// [{pfad, von, bis}], ziel?} (without `ziel` the server takes the lowest free macro, with it that macro is replaced); delete = POST /lernen/loeschen {pfad}.
// The server checks every rule again (areas/learn/targets.ts makroZielFehler); the page only marks what cannot work.
import { zielLabel } from './register_view.js';
import { bestaetige } from './dock/bestaetigen.js';

export const MAX_ZIELE = 8;
export const MAX_NAME = 24;
// Targets a controller macro cannot reach: rows the project owns, stream aliases, page-owned targets (see makroZielFehler).
const KEIN_ZIEL = /^(spur|rack|grp|ret|erz|ins|pm|steuermakro|seite|modul|<kanal>)(\/|$)/;

/** The continuous core rows a macro row can pick: `ziele` = GET /register/ziele ({pfad, art?}). */
export const makroZiele = (ziele) => (ziele ?? []).filter((z) => (z.art ?? 'regler') === 'regler' && z.einheit !== 'stufe' && !KEIN_ZIEL.test(z.pfad)).map((z) => z.pfad);

/**
 * The knob tiles of place `platz` with its controller macros laid on: a free knob tile on which a macro lies becomes occupied (ziel = the macro,
 * label = its name, `makro` = the macro path). An entry on the tile stays as it is. `makros` = `lern.makros` of GET /lernen.
 */
export const makroKacheln = (ks, makros, platz) => ks.map((k) => {
  const m = k.ziel || k.typ !== 'cc' ? null : (makros ?? []).find((x) => x.platz === platz && x.nr === k.nr && x.kanal === k.kanal);
  return m ? { ...k, ziel: m.ziel, makro: m.ziel, label: m.name ?? `Macro ${String(m.ziel).split('/')[1]}`, modul: 'Controller macros', modulId: 'steuermakro' } : k;
});
let fokusMakro = null;
/** The next macro block opens this macro (a click on its tile): its card is marked and scrolled into view once. */
export const fokussiereMakro = (ziel) => { fokusMakro = ziel; };

/** The name of the control on a place: `knoepfe` = knob tiles ({name, kanal, nr}); an unknown control reads "CC n · ch k". */
function knopfName(opt, kanal, nr) {
  const k = (opt.knoepfe ?? []).filter((x) => x.nr === nr);
  const f = k.find((x) => x.kanal === kanal) ?? k[0];
  return f ? f.name : `CC ${nr} · ch ${kanal === 0 ? 'any' : kanal}`;   // channel 0 = any channel, as register_view.js says
}
/** A target row is usable when it has a path and two different numbers. */
export const zielGueltig = (z) => !!String(z.pfad ?? '').trim() && Number.isFinite(z.von) && Number.isFinite(z.bis) && z.von !== z.bis;

/**
 * The rows of the macro block: one per controller macro of the place (`opt.platz`; without it every place), in macro order, with the name, the knob and its
 * targets labelled by zielLabel (`ziele` = GET /register/ziele, for the knob names of graph rows). A target with `von` equal to `bis` is `gueltig: false`.
 */
export function makroAnsicht(lern, ziele, opt = {}) {
  const namen = new Map((ziele ?? []).filter((z) => z.name).map((z) => [z.pfad, z.name]));
  const nummer = (m) => Number(String(m.ziel).split('/')[1]);
  return (lern?.makros ?? []).filter((m) => opt.platz === undefined || m.platz === opt.platz).sort((a, b) => nummer(a) - nummer(b)).map((m) => {
    const zeilen = (m.ziele ?? []).map((z) => {
      const t = { pfad: z.ziel, von: z.von, bis: z.bis };
      return { ...t, label: zielLabel(z.ziel, namen.get(z.ziel)), gueltig: zielGueltig(t) };
    });
    const knopf = knopfName(opt, m.kanal, m.nr);
    const gueltig = zeilen.length > 0 && zeilen.every((z) => z.gueltig);
    return { ziel: m.ziel, name: m.name ?? `Macro ${nummer(m)}`, platz: m.platz, kanal: m.kanal, nr: m.nr, knopf, ziele: zeilen, gueltig };
  });
}

/** The body of POST /lernen/makro for a draft `{ziel?, name, platz, kanal, nr, ziele: [{pfad, von, bis}]}`. */
export function makroKoerper(e) {
  const name = String(e.name ?? '').trim().slice(0, MAX_NAME);
  const ziele = e.ziele.map((z) => ({ pfad: String(z.pfad).trim(), von: z.von, bis: z.bis }));
  return { ...(e.ziel ? { ziel: e.ziel } : {}), platz: e.platz, kanal: e.kanal, nr: e.nr, ...(name ? { name } : {}), ziele };
}
/** POST the draft through `opt.fetch` (default fetch): { ok, ziel, text } with the server's text on a refusal. */
export async function speichereMakro(e, opt = {}) {
  const r = await postJson(opt, '/lernen/makro', makroKoerper(e));
  return { ok: r.ok, ziel: r.j?.ziel ?? null, text: r.ok ? `Saved ${r.j?.ziel ?? 'the macro'}` : r.text };
}
export async function loescheMakro(pfad, opt = {}) {
  const r = await postJson(opt, '/lernen/loeschen', { pfad });
  return { ok: r.ok, text: r.ok ? `Deleted ${pfad}` : r.text };
}
async function postJson(opt, pfad, daten) {
  let r = null, j = null;
  const kopf = { 'content-type': 'application/json' };
  try {
    r = await (opt.fetch ?? fetch)(pfad, { method: 'POST', headers: kopf, body: JSON.stringify(daten) });
    j = await r.json?.().catch(() => null);
  } catch { /* shown below */ }
  return { ok: !!r?.ok, j, text: !r ? 'The page server did not answer' : String(j?.text ?? j?.fehler ?? r.status) };
}

// The drafts under edit survive a redraw of the window: key = the macro (steuermakro/<n>) or `neu:<place>`.
const entwuerfe = new Map();
const leererEntwurf = (platz, kn) => ({ ziel: null, name: '', platz, kanal: kn?.kanal ?? 1, nr: kn?.nr ?? null, ziele: [{ pfad: '', von: 0, bis: 1 }] });
const ausMakro = (a) => ({
  ziel: a.ziel, name: a.name, platz: a.platz, kanal: a.kanal, nr: a.nr, ziele: a.ziele.map(({ pfad, von, bis }) => ({ pfad, von, bis })),
});

function feld(tag, klasse, attr = {}) {
  const e = document.createElement(tag);
  e.classList.add(klasse);
  for (const [k, v] of Object.entries(attr)) e.setAttribute(k, String(v));
  return e;
}
const knopf = (text, titel, klick) => {
  const b = feld('button', 'reg-learn', { type: 'button', title: titel });
  b.textContent = text;
  b.addEventListener('click', (ev) => { ev?.stopPropagation?.(); klick(); });
  return b;
};
const zahl = (text) => (String(text).trim() === '' ? NaN : Number(text));

/**
 * The "Controller macros" block: a card per macro of the place and a card for a new one. `ansicht` = makroAnsicht rows, `opt`: platz, knoepfe (knob tiles),
 * ziele (paths for the target lists, makroZiele), `speichere(entwurf)`, `loesche(pfad)` (both return the {ok, text} of the helpers above, then the caller
 * rereads and redraws), `zeigeText(text)`, `bestaetige(text) -> Promise<boolean>` (default: the dock dialog; DELETE asks before it removes a macro).
 */
export function baueMakros(el, ansicht, opt = {}) {
  const wurzel = feld('div', 'reg-makros');
  const kopf = feld('div', 'reg-wahl-titel');
  kopf.textContent = 'Controller macros';
  wurzel.append(kopf);
  const liste = feld('datalist', 'reg-makro-ziele', { id: 'reg-makro-ziele' });
  for (const p of opt.ziele ?? []) { const o = document.createElement('option'); o.setAttribute('value', p); liste.append(o); }
  wurzel.append(liste);
  const karten = ansicht.map((a) => ({ schluessel: a.ziel, entwurf: entwuerfe.get(a.ziel) ?? ausMakro(a) }));
  const neu = `neu:${opt.platz}`;
  karten.push({ schluessel: neu, entwurf: entwuerfe.get(neu) ?? leererEntwurf(opt.platz, (opt.knoepfe ?? []).find((x) => !x.ziel)) });   // never a knob that already carries an entry or a macro
  for (const { schluessel, entwurf } of karten) wurzel.append(karte(schluessel, entwurf, schluessel === neu, opt));
  el.replaceChildren(wurzel);
}

function karte(schluessel, e, istNeu, opt) {
  const k = feld('div', 'reg-makro', { 'data-makro': schluessel });
  if (!istNeu && schluessel === opt.fokus) k.classList.add('offen');
  const merke = () => entwuerfe.set(schluessel, e);
  const kopfzeile = feld('div', 'reg-makro-kopf');
  const platzhalter = istNeu ? 'New macro: name' : 'Name';
  const name = feld('input', 'reg-makro-name', { type: 'text', maxlength: MAX_NAME, 'aria-label': 'Macro name', placeholder: platzhalter });
  name.value = e.name;
  name.addEventListener('input', () => { e.name = name.value; merke(); });
  const knob = feld('select', 'reg-makro-knopf', { 'aria-label': 'Knob of the macro', title: 'The control of this device that moves the macro' });
  const knoepfe = (opt.knoepfe ?? []).slice();
  if (!istNeu && !knoepfe.some((x) => x.nr === e.nr && x.kanal === e.kanal)) knoepfe.push({ name: knopfName(opt, e.kanal, e.nr), kanal: e.kanal, nr: e.nr });
  if (!Number.isInteger(e.nr)) {   // no free knob to default to: the person picks one
    const o = document.createElement('option');
    o.setAttribute('value', '');
    o.textContent = 'Pick a free knob';
    knob.append(o);
  }
  for (const x of knoepfe) {
    const o = document.createElement('option');
    o.setAttribute('value', `${x.kanal}:${x.nr}`);
    const belegt = !!x.ziel && x.makro !== e.ziel;   // a knob with an entry or another macro cannot take this macro
    o.textContent = belegt ? `${x.name} · in use: ${x.makro ? 'macro' : x.ziel}` : x.name;
    if (belegt) o.setAttribute('disabled', '');
    if (x.kanal === e.kanal && x.nr === e.nr) o.setAttribute('selected', '');
    knob.append(o);
  }
  knob.value = Number.isInteger(e.nr) ? `${e.kanal}:${e.nr}` : '';
  knob.addEventListener('change', () => { const [kanal, nr] = String(knob.value).split(':').map(Number); e.kanal = kanal || e.kanal; e.nr = Number.isInteger(nr) && knob.value !== '' ? nr : null; merke(); });
  kopfzeile.append(name, knob);
  k.append(kopfzeile);
  e.ziele.forEach((z, i) => {
    const r = feld('div', 'reg-makro-ziel');
    const pfad = feld('input', 'reg-ziel', { type: 'text', list: 'reg-makro-ziele', placeholder: 'target, e.g. deck/1/filter', 'aria-label': 'Target row' });
    const von = feld('input', 'reg-makro-zahl', { type: 'number', step: 'any', 'aria-label': 'From value', title: 'Value at the knob minimum' });
    const bis = feld('input', 'reg-makro-zahl', { type: 'number', step: 'any', 'aria-label': 'To value', title: 'Value at the knob maximum' });
    pfad.value = z.pfad; von.value = String(z.von); bis.value = String(z.bis);
    const pruefe = () => r.classList.toggle('ungueltig', !zielGueltig(z));
    pfad.addEventListener('input', () => { z.pfad = pfad.value; merke(); pruefe(); });
    von.addEventListener('input', () => { z.von = zahl(von.value); merke(); pruefe(); });
    bis.addEventListener('input', () => { z.bis = zahl(bis.value); merke(); pruefe(); });
    pruefe();
    const weg = knopf('X', 'Remove this target', () => { e.ziele.splice(i, 1); merke(); opt.neuZeichnen?.(); });
    r.append(pfad, von, bis, weg);
    k.append(r);
  });
  const aktionen = feld('div', 'reg-makro-aktionen');
  const mehr = knopf('ADD TARGET', `Up to ${MAX_ZIELE} targets`, () => {
    if (e.ziele.length < MAX_ZIELE) { e.ziele.push({ pfad: '', von: 0, bis: 1 }); merke(); opt.neuZeichnen?.(); }
  });
  const speichern = knopf('SAVE', 'Save the macro and load it into the core', async () => {
    const belegtJetzt = (opt.knoepfe ?? []).some((x) => x.kanal === e.kanal && x.nr === e.nr && !!x.ziel && x.makro !== e.ziel);   // a draft outlives redraws: the knob may have been taken since
    if (!Number.isInteger(e.nr) || belegtJetzt) { opt.zeigeText?.('Pick a knob that carries no entry'); return; }
    if (!e.ziele.length || !e.ziele.every(zielGueltig)) { opt.zeigeText?.('Every target needs a row and two different values'); return; }
    const r = await opt.speichere?.(e);
    if (r?.ok) entwuerfe.delete(schluessel); else merke();
    opt.zeigeText?.(r?.text ?? '');
  });
  aktionen.append(mehr, speichern);
  if (!istNeu) {
    aktionen.append(knopf('DELETE', 'Delete this macro', async () => {
      const wie = String(e.name ?? '').trim() || `Macro ${String(e.ziel).split('/')[1]}`;
      if (!(await (opt.bestaetige ?? bestaetige)(`Delete the macro ${wie}?`))) return;   // a Promise: always awaited
      const r = await opt.loesche?.(e.ziel);
      if (r?.ok) entwuerfe.delete(schluessel);
      opt.zeigeText?.(r?.text ?? '');
    }));
  }
  k.append(aktionen);
  return k;
}

// The macro block of a place under the knob rows: a save or delete rereads the learn table and redraws. c: { platz, ks, zieleAlle, lernHolen, holeRegister, zeichne, spurEl }.
export function makroBereich(inhalt, c) {
  const blatt = document.createElement('div'), sag = (t) => { if (c.spurEl) c.spurEl.textContent = t; };
  const nach = async (r) => { await c.lernHolen?.hole?.(); await c.holeRegister(); sag(r.text); c.zeichne(true); return r; };
  const fokus = fokusMakro; fokusMakro = null;
  const mopt = { platz: c.platz, knoepfe: c.ks.filter((k) => k.art === 'knob'), ziele: makroZiele(c.zieleAlle), fokus };
  mopt.neuZeichnen = () => c.zeichne(true); mopt.zeigeText = sag;
  const sicht = makroAnsicht(c.lernHolen?.stand?.(), c.zieleAlle, mopt);
  baueMakros(blatt, sicht, { ...mopt, speichere: async (e) => nach(await speichereMakro(e)), loesche: async (p) => nach(await loescheMakro(p)) });
  inhalt.append(blatt);
  if (fokus) blatt.querySelector?.(`[data-makro="${fokus}"]`)?.scrollIntoView?.({ block: 'nearest' });
}
