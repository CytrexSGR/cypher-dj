// Workbench shelf tab INSTRUMENTS (sample player stage 2): the stored multisample instruments, each with TO TRACK and DELETE.
// Routes (page server): GET /sampler/instrumente {instrumente: [{id, name, noten, zonen, bytes, erstellt, schleifen?, release?, stimmen?}]} (stimmen: voices of the stored graph, shown when above 16), POST /sampler/instrument/spur {id},
// POST /sampler/instrument/blenden {id, taste_blende?, vel_blende?, frei_halte?} (stage 2c: KEY XFADE 0..24 keys, VEL XFADE 0..127, REL HOLD 0..60 s; 0 is off),
// POST /sampler/instrument/loeschen {id} (refused while something plays it; the text names the places). Class names carry the prefix w-ins-.
import { groesseText, mehrzahl } from './regal_samples.js';
import { oeffneKarte } from './instrument_map.js';
import { spurGesperrt, spurTitel } from './module_entsteht.js';

export const INSTRUMENTE_TEXT = {
  hint: 'TO TRACK puts an instrument on a new track · DELETE removes an instrument that nothing plays',
  leer: 'No instruments yet. Open a folder of note samples in SAMPLES and use INSTRUMENT TO TRACK.',
  liest: 'Reading…',
  liestLang: 'Reading instruments… the first read can take a few seconds',
  keinModul: 'Open a module first.',
  spurTitel: 'Put this instrument on a new track',
  wegTitel: 'Delete this instrument with its samples',
  karteTitel: 'Show the zones of this instrument',
};
// the three stage 2c controls of a zone instrument: the route field, the label, the unit shown, the upper limit and whether only whole numbers are valid
export const BLENDEN_FELDER = [
  { feld: 'taste_blende', label: 'KEY XFADE', einheit: 'keys', max: 24, ganz: true, titel: 'Cross-fade between neighbouring key ranges, in keys (0 = off)' },
  { feld: 'vel_blende', label: 'VEL XFADE', einheit: 'vel', max: 127, ganz: true, titel: 'Cross-fade between neighbouring velocity layers, in velocity steps (0 = off)' },
  { feld: 'frei_halte', label: 'REL HOLD', einheit: 's', max: 60, ganz: false, titel: 'A release sample halves its level for every this many seconds the key was held (0 = off)' },
];
// the value typed into a control, clamped into its range (a whole number where only those are valid); not a number: null
export function blendeKlemme(def, text) {
  const x = Number(String(text).trim().replace(',', '.'));
  if (String(text).trim() === '' || !Number.isFinite(x)) return null;
  const v = Math.max(0, Math.min(def.max, def.ganz ? Math.round(x) : Math.round(x * 100) / 100));
  return v;
}
// what the empty list says while the read runs: the short text first, the long one after 1 s, with the seconds once the read passes 3 s
export const liestText = (ms) => (ms < 1000 ? INSTRUMENTE_TEXT.liest : ms < 3000 ? INSTRUMENTE_TEXT.liestLang : `${INSTRUMENTE_TEXT.liestLang} (${Math.floor(ms / 1000)} s)`);
export const loeschFrage = (name) => `Delete the instrument "${name}"? This cannot be undone.`;

// the rows of the answer of GET /sampler/instrumente: a broken entry (no id or name) is left out; newest first, then by name
export function instrumentZeilen(antwort) {
  const liste = Array.isArray(antwort?.instrumente) ? antwort.instrumente : [];
  return liste.filter((x) => typeof x?.id === 'string' && typeof x?.name === 'string').map((x) => ({
    id: x.id, name: x.name, erstellt: typeof x.erstellt === 'string' ? x.erstellt : '',
    blenden: { taste_blende: x.blenden?.taste_blende ?? 0, vel_blende: x.blenden?.vel_blende ?? 0, frei_halte: x.blenden?.frei_halte ?? 0 },
    info: [mehrzahl(x.noten ?? 0, 'note', 'notes'), mehrzahl(x.zonen ?? 0, 'zone', 'zones'),
      ...(x.schleifen > 0 ? ['looped'] : []), ...(x.release > 0 ? [`${x.release} release`] : []), ...(x.stimmen > 16 ? [`${x.stimmen} voices`] : [])].join(' · '),
    groesse: groesseText(x.bytes),
  })).sort((a, b) => b.erstellt.localeCompare(a.erstellt) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
const markiere = (e, name) => { e.setAttribute('data-w', name); return e; };

// opt.host: the element the tab draws into; opt.setzeHinweis(text|null); opt.refusalText(r). Returns {zeige, verberge, lade}.
export function bindeInstrumente(ctx, { host, setzeHinweis = () => {}, refusalText = (r) => ctx.antwortText(r) }) {
  const { st } = ctx;
  let aktiv = false, daten = null, fehler = null, nr = 0, macht = false, liestSeit = null, liestUhr = null;
  const wurzelEl = el('div', 'w-ins');
  const liste = el('div', 'w-ins-liste');
  wurzelEl.append(liste);

  // the search view (regal_suche.js) draws rows of this binder into its own host: their buttons follow the same state
  const fremde = new Set();
  const alle = (sel) => [liste, ...fremde].flatMap((h) => [...h.querySelectorAll(sel)]);
  const zeigeKnoepfe = () => {
    for (const b of alle('[data-w="instrument-spur"]')) {
      b.disabled = spurGesperrt(st, macht);
      b.setAttribute('title', spurTitel(st, INSTRUMENTE_TEXT.spurTitel, INSTRUMENTE_TEXT.keinModul));
    }
    for (const b of alle('[data-w="instrument-weg"]')) b.disabled = macht;
  };
  // the stage 2c controls of one row: each is a number field that sends its value when it is left
  function baueBlenden(z) {
    const box = markiere(el('div', 'w-ins-blenden'), 'instrument-blenden');
    for (const def of BLENDEN_FELDER) {
      const l = el('label', 'w-ins-blende'); l.setAttribute('title', def.titel);
      const i = el('input', 'w-ins-feld'); i.type = 'number'; i.min = '0'; i.max = String(def.max); i.step = def.ganz ? '1' : '0.1';
      i.value = String(z.blenden[def.feld]); markiere(i, `instrument-${def.feld}`);
      i.addEventListener('change', () => setzeBlende(z, def, i));
      l.append(el('span', 'w-ins-blende-name', def.label), i, el('span', 'w-ins-blende-einheit', def.einheit));
      box.append(l);
    }
    return box;
  }
  // what happened to the values, by the answer fields of POST /sampler/instrument/blenden
  function blendeText(label, v, j) {
    if (typeof j?.neu_laden_fehler === 'string') return `${label} ${v}: stored, but could not be applied to the running track: ${j.neu_laden_fehler}`;
    if (j?.neu_geladen === true) return `${label} ${v}: applied to the running track`;
    if (j?.neu_laden_aufgeschoben === true) return `${label} ${v}: stored, applied when the running freeze, export or recording ends`;
    return `${label} ${v}: stored, applied when the instrument is put on a track`;
  }
  async function setzeBlende(z, def, feld) {
    const v = blendeKlemme(def, feld.value);
    if (v === null) { feld.value = String(z.blenden[def.feld]); return; }
    feld.value = String(v);
    if (v === z.blenden[def.feld]) return;
    const r = await ctx.holeJson('/sampler/instrument/blenden', { id: z.id, [def.feld]: v });
    if (r.status !== 200) { feld.value = String(z.blenden[def.feld]); ctx.melde(refusalText(r), true); return; }
    z.blenden[def.feld] = v;
    ctx.melde(blendeText(def.label, v, r.j), typeof r.j?.neu_laden_fehler === 'string');
  }
  // one row of a stored instrument (`z` as instrumentZeilen gives it)
  function baueZeile(z) {
    const r = markiere(el('div', 'w-ins-zeile'), 'instrument-zeile'); r.setAttribute('data-id', z.id); r.setAttribute('title', z.id);
    r.append(el('span', 'w-ins-name', z.name), el('span', 'w-ins-info', z.info), el('span', 'w-ins-groesse', z.groesse));
    const spur = el('button', 'w-ins-knopf tb tb-klein', 'TO TRACK'); spur.type = 'button'; markiere(spur, 'instrument-spur');
    spur.addEventListener('click', () => zuSpur(z));
    const weg = el('button', 'w-ins-knopf tb tb-klein tb-gefahr', 'DELETE'); weg.type = 'button'; markiere(weg, 'instrument-weg');
    weg.setAttribute('title', INSTRUMENTE_TEXT.wegTitel);
    weg.addEventListener('click', () => loesche(z));
    const karte = el('button', 'w-ins-knopf tb tb-klein', 'MAP'); karte.type = 'button'; markiere(karte, 'instrument-karte');
    karte.setAttribute('title', INSTRUMENTE_TEXT.karteTitel);
    karte.addEventListener('click', () => oeffneKarte(ctx, z));   // ctx.fenster is read at click time
    r.append(karte, spur, weg);
    r.append(baueBlenden(z));
    return r;
  }
  function zeichne() {
    if (!daten) { liste.replaceChildren(el('div', 'w-ins-leer', fehler ?? liestText(liestSeit !== null ? Date.now() - liestSeit : 0))); return; }
    const zeilen = instrumentZeilen(daten).map(baueZeile);
    liste.replaceChildren(...(zeilen.length ? zeilen : [el('div', 'w-ins-leer', INSTRUMENTE_TEXT.leer)]));
    zeigeKnoepfe();
  }
  async function lade() {
    const mein = ++nr;
    // while nothing is read yet, the text grows with the wait; the timer lives only as long as this request
    if (!daten) {
      liestSeit = Date.now(); clearTimeout(liestUhr);
      const tick = () => { if (mein !== nr || daten || liestSeit === null) return; if (aktiv) zeichne(); liestUhr = setTimeout(tick, 1000); };
      liestUhr = setTimeout(tick, 1000);
    }
    const r = await ctx.holeGet('/sampler/instrumente');
    if (mein !== nr) return;   // a newer request is on its way
    clearTimeout(liestUhr); liestSeit = null;
    const ok = r.status === 200 && Array.isArray(r.j?.instrumente);
    daten = ok ? r.j : daten;
    fehler = ok ? null : refusalText(r);
    if (aktiv) zeichne();
  }
  async function zuSpur(z) {
    if (macht) return;
    if (!st.projekt && !st.entsteht) { ctx.melde(INSTRUMENTE_TEXT.keinModul, true); return; }
    macht = true; zeigeKnoepfe();
    try {
      if (st.entsteht && !(await ctx.warteAufModul())) return;   // the module did not come: its own message says why
      const slug = st.slug;
      const r = await ctx.holeJson('/sampler/instrument/spur', { id: z.id });
      if (r.status !== 200 || !r.j?.projekt) { ctx.melde(refusalText(r), true); return; }
      if (st.slug !== slug) { ctx.melde('The track was added to the module you just left.'); return; }
      ctx.uebernimm(slug, r.j.projekt);
      if (typeof r.j.spur_id === 'string') ctx.waehle(r.j.spur_id);
      if (typeof r.j.text === 'string' && r.j.text !== '') ctx.melde(r.j.text);
    } finally { macht = false; zeigeKnoepfe(); }
  }
  async function loesche(z) {
    if (macht || !(await ctx.frage(loeschFrage(z.name)))) return;
    macht = true; zeigeKnoepfe();
    try {
      const r = await ctx.holeJson('/sampler/instrument/loeschen', { id: z.id });
      if (r.status !== 200) ctx.melde(refusalText(r), true);
    } finally { macht = false; zeigeKnoepfe(); lade(); ctx.beiInstrumentGeaendert?.(); }
  }

  ctx.beimProjekt.push(() => { if (aktiv) zeigeKnoepfe(); });
  ctx.beimEntsteht.push(() => { if (aktiv) zeigeKnoepfe(); });
  ctx.beimSichtwechsel.push((sichtbar) => { if (sichtbar && aktiv) lade(); });
  // a build that ended while this tab is shown adds a row (regal_samples.js calls it)
  const vorher = ctx.beiInstrumentGebaut;
  ctx.beiInstrumentGebaut = () => { vorher?.(); if (aktiv) lade(); };

  return {
    lade,
    // the search view: the row of the stored instrument `z` (a hit of GET /suche is the row of GET /sampler/instrumente) for `suchHost`
    zeileFuer(z, suchHost) { fremde.add(suchHost); const [r] = instrumentZeilen({ instrumente: [z] }); return r ? baueZeile(r) : null; },
    zeigeKnoepfe,
    zeige() { aktiv = true; setzeHinweis(null); host.replaceChildren(wurzelEl); zeichne(); if (st.sichtbar) lade(); },
    verberge() { aktiv = false; setzeHinweis(null); },
  };
}
