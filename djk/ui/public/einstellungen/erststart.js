// Guide of the first start, DOM part (settings plan task 12, spec section 7): three steps, then the closing run with progress. The state machine
// and the write plan are in erststart_model.js; the page (einstellungen.js) opens this when called with ?erststart=1.
import { fehlerText, fortschritt, neu, schreibPlan, setzeHeadphones, setzeHeim, setzeMusik, setzeSenke, weiter, willkommen, zurueck } from './erststart_model.js';
import { antwortText, headphoneChoices } from './model.js';

const TITEL = { musik: 'Your music', ausgabe: 'Where it plays', heim: 'Your home folder' };
const NUMMER = { musik: 1, ausgabe: 2, heim: 3 };
const TAKT_MS = 1000;

const el = (doc) => (tag, o = {}, ...kinder) => {
  const e = doc.createElement(tag);
  if (o.klasse) e.className = o.klasse;
  if (o.text !== undefined) e.textContent = o.text;
  for (const [k, v] of Object.entries(o.eig ?? {})) e[k] = v;
  for (const [k, v] of Object.entries(o.attr ?? {})) e.setAttribute(k, v);
  for (const [n, f] of Object.entries(o.auf ?? {})) e.addEventListener(n, f);
  e.append(...kinder.filter(Boolean));
  return e;
};

/** Builds the guide into `wurzel`. `api.get/post/put` answer {code, j}; `waehle(art)` opens the folder picker; `fertig()` is called when the guide ends;
 *  `aktualisiere()` reloads the settings state of the page (the bar with APPLY NOW) after the guide wrote settings. */
export function baueFuehrung({ doc, wurzel, api, waehle, fertig, aktualisiere = () => {}, zeit = { setze: (f, ms) => setTimeout(f, ms) } }) {
  const h = el(doc);
  let s = neu();
  let senken = [];
  let headphones = [];
  let meldung = '';
  let lauf = null;   // the closing run: { stand }
  const getan = new Set();   // writes already made (a retry does not repeat them)
  const ok = (r) => r.code >= 200 && r.code < 300 && r.j?.ok !== false;

  async function start() {
    const r = await api.get('/einstellungen/erststart');
    const heim = ok(r) ? (r.j?.heim ?? '') : '';
    const test = ok(r) && r.j?.testinstanz === true;
    s = neu({ testinstanz: test, heim });
    const rs = await api.get('/einstellungen/senken');
    senken = ok(rs) ? (rs.j?.senken ?? []) : [];
    headphones = ok(rs) ? (rs.j?.headphones ?? []) : [];
    // a test instance never plays on the owner's speakers by default; the main one offers the system default first
    const stumm = senken.find((k) => k.name === 'cypher_stumm');
    const vorgabe = test ? stumm : (senken.find((k) => k.standard) ?? stumm);
    if (vorgabe) s = setzeSenke(s, vorgabe.name);
    zeichne();
  }

  const knopf = (text, auf, o = {}) => h('button', { klasse: o.haupt ? 'haupt' : '', text, eig: { type: 'button', disabled: Boolean(o.aus) }, attr: o.attr ?? {}, auf: { click: auf } });
  const ueberspringen = async () => {
    const r = await api.post('/einstellungen/erststart/ueberspringen', {});
    if (!ok(r)) { meldung = antwortText(r.j, r.code); return zeichne(); }
    fertig();
  };

  const headphoneRadios = () => [{ name: '', titel: 'Automatic' }, { name: 'off', titel: 'No headphones' }, ...headphoneChoices(headphones, senken, s.senke)]
    .map((k) => h('label', { klasse: 'option' },
      h('input', { eig: { type: 'radio', name: 'headphones', checked: s.headphones === k.name, value: k.name, disabled: Boolean(k.disabled) }, auf: { change: () => { s = setzeHeadphones(s, k.name); } } }),
      h('span', { text: k.titel })));

  function schrittInhalt() {
    if (s.schritt === 'musik') {
      return [
        h('p', { klasse: 'hilfe', text: 'Pick the folder where your tracks live. The studio reads it into its library; your files are not moved or changed.' }),
        h('div', { klasse: 'wahl' },
          h('span', { klasse: 'festwert', text: s.musik ?? '(no folder chosen yet)', attr: { 'data-rolle': 'musik-pfad' } }),
          knopf(s.musik ? 'CHANGE' : 'CHOOSE', async () => { const g = await waehle({ titel: 'Choose your music folder', art: 'ordner', start: '' }); if (g) { s = setzeMusik(s, g); zeichne(); } }, { attr: { 'data-rolle': 'musik-waehlen' } })),
      ];
    }
    if (s.schritt === 'ausgabe') {
      const phones = h('div', { klasse: 'optionen', attr: { role: 'radiogroup', 'aria-label': 'Headphones' } }, ...headphoneRadios());
      return [
        h('p', { klasse: 'hilfe', text: 'Choose the output the studio plays on. "Silent" keeps it off your speakers until you decide.' }),
        h('div', { klasse: 'optionen', attr: { role: 'radiogroup', 'aria-label': 'Audio output' } }, ...senken.map((k) => h('label', { klasse: 'option' },
          // only the headphone list is built again, so the focus stays on the output radios
          h('input', { eig: { type: 'radio', name: 'senke', checked: s.senke === k.name, value: k.name }, auf: { change: () => { s = setzeSenke(s, k.name); phones.replaceChildren(...headphoneRadios()); } } }),
          h('span', { text: k.standard ? `${k.titel} (system default)` : k.titel })))),
        h('h3', { klasse: 'schrittname', text: 'Headphones' }),
        h('p', { klasse: 'hilfe', text: 'Where you pre-listen a track before the room hears it. Automatic uses outputs 3 and 4 of the audio output when it has them (a sound card set to a four channel profile such as Surround 4.0), never the rear speakers of a 5.1 or 7.1 output.' }),
        phones,
      ];
    }
    if (s.schritt === 'heim') {
      return [
        h('p', { klasse: 'hilfe', text: 'Your own projects, sounds and presets go here. The shown folder is fine for most people; change it only if you want them on another disk.' }),
        h('div', { klasse: 'wahl' },
          h('span', { klasse: 'festwert', text: s.heimWert || '(not known)', attr: { 'data-rolle': 'heim-pfad' } }),
          knopf('CHANGE', async () => { const g = await waehle({ titel: 'Choose a home folder', art: 'ordner', start: '' }); if (g) { s = setzeHeim(s, g); zeichne(); } }, { attr: { 'data-rolle': 'heim-aendern' } }),
          s.heimGeaendert ? knopf('KEEP THE DEFAULT', () => { s = setzeHeim(s, s.heimStandard); zeichne(); }) : null),
      ];
    }
    return abschlussInhalt();
  }

  function abschlussInhalt() {
    const f = fortschritt(lauf?.stand);
    const zeilen = (lauf?.stand?.zeilen ?? []).slice(-8);
    return [
      h('p', { klasse: `fortschritt${f.problem ? ' problem' : ''}`, text: f.text, attr: { 'data-rolle': 'fortschritt', role: 'status' } }),
      h('div', { klasse: 'protokoll', attr: { 'aria-label': 'Progress details' } }, ...zeilen.map((z) => h('div', { klasse: /^\[PROBLEM\]/.test(z.zeile) ? 'problem' : '', text: z.zeile }))),
      f.fertig ? h('p', { klasse: 'hilfe', text: f.problem ? 'The lines marked PROBLEM say what to fix. You can go on and use the studio; run the check again later with djk-doctor.' : 'Your studio is ready.' }) : null,
      f.fertig ? knopf('OPEN THE SETTINGS', fertig, { haupt: true, attr: { 'data-rolle': 'fertig' } }) : null,
    ];
  }

  function zeichne() {
    wurzel.textContent = '';
    const nr = NUMMER[s.schritt];
    wurzel.append(
      ...(willkommen(s) ? [h('p', { klasse: 'willkommen', text: willkommen(s), attr: { 'data-rolle': 'willkommen' } })] : []),
      h('h2', { text: nr ? `Step ${nr} of 3` : 'Getting ready' }),
      h('h3', { klasse: 'schrittname', text: TITEL[s.schritt] ?? 'Setting up' }),
      ...schrittInhalt(),
      h('p', { klasse: 'zeilenfehler', text: fehlerText(s.fehler) || meldung, attr: { role: 'alert' } }),
    );
    if (s.schritt === 'abschluss') return;
    wurzel.append(h('div', { klasse: 'knoepfe' },
      s.schritt !== 'musik' ? knopf('BACK', () => { s = zurueck(s); meldung = ''; zeichne(); }) : null,
      knopf(s.schritt === 'heim' ? (s.heimGeaendert ? 'USE THIS AND FINISH' : 'KEEP AND FINISH') : 'NEXT', () => { meldung = ''; const n = weiter(s); s = n; if (n.schritt === 'abschluss') abschluss(); else zeichne(); }, { haupt: true, attr: { 'data-rolle': 'weiter' } }),
      h('span', { klasse: 'platz' }),
      knopf('SKIP THE GUIDE', ueberspringen, { attr: { 'data-rolle': 'ueberspringen' } })));
  }

  // writes first (the source through /quellen, the settings through PUT), then the closing run
  async function abschluss() {
    lauf = { stand: { phase: 'leer' } };
    zeichne();
    const rq = await api.get('/quellen');
    const namen = ok(rq) ? (rq.j?.wurzeln ?? []).map((w) => w.name) : [];
    for (const p of schreibPlan(s, namen)) {
      const schluessel = p.art === 'quelle' ? 'quelle' : p.id;
      if (getan.has(schluessel)) continue;
      const r = p.art === 'quelle' ? await api.post('/quellen/dazu', { name: p.name, pfad: p.pfad, art: p.quellenart })
        : await api.put(`/einstellungen/${encodeURIComponent(p.id)}`, { wert: p.wert });
      if (!ok(r)) return rueckfall(`${p.art === 'quelle' ? 'The music folder' : p.id} could not be saved: ${antwortText(r.j, r.code)}`);
      getan.add(schluessel);
    }
    const r = await api.post('/einstellungen/erststart/abschluss', {});
    if (!ok(r) && r.j?.grund !== 'erststart_laeuft') return rueckfall(antwortText(r.j, r.code));
    lauf = { stand: { phase: 'laeuft', schritt: 'starter', zeilen: [], probleme: [] } };
    zeichne();
    await folge();
  }
  function rueckfall(text) { s = { ...s, schritt: 'heim' }; meldung = text; lauf = null; zeichne(); }

  async function folge() {
    for (;;) {
      const r = await api.get('/einstellungen/erststart/stand');
      if (ok(r)) { lauf = { stand: r.j }; zeichne(); if (r.j?.fertig) { await aktualisiere(); return; } }
      await new Promise((f) => zeit.setze(f, TAKT_MS));
    }
  }

  return { start, zeichne, zustand: () => s };
}
