// Settings page, DOM part: sections by group, one widget per typ, the pending bar. Everything it shows comes from GET /einstellungen; the model
// (model.js) decides what a row is. A row is replaced when its state changed, never the whole page, so a field being typed in is not lost.
import { abschnitte, antwortText, balkenText, editorZiel, feldModell, headphoneChoices, sendeWert } from './model.js';
import { waehleOrdner } from '../browser/ordner_dialog.js';
import { baueFuehrung } from './erststart.js';

const SPEICHER_SCHLUESSEL = 'djk.einstellungen.experte';
const SPERRE_MS = 5000;   // after "music is playing" Apply stays off this long, then it may ask again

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

export function baueSeite({ doc, wurzel, api, speicher, zeit = { setze: (f, ms) => setTimeout(f, ms) } }) {
  const h = el(doc);
  let liste = [];
  let ausstehend = { neustart_seite: [], neustart_studio: [] };
  let senken = null;
  let headphones = [];
  let experte = false;
  let klingt = false;
  const zeilen = new Map();    // id -> { el, stand }
  const fehlerText = new Map(); // id -> last refusal of that row

  const meldung = (text, art = 'info') => { wurzel.meldung.textContent = text; wurzel.meldung.className = `meldung ${art}`; };
  const ok = (r) => r.code >= 200 && r.code < 300 && r.j?.ok !== false;

  async function senkenHolen() {
    if (senken) return senken;
    const r = await api.get('/einstellungen/senken');
    senken = ok(r) ? (r.j?.senken ?? []) : [];
    headphones = ok(r) ? (r.j?.headphones ?? []) : [];
    return senken;
  }

  const audioOutput = () => liste.find((y) => y.id === 'audio.master')?.wert ?? null;
  // what a row shows: its own state, the last refusal, and for the headphones also the audio output (its pair is not a choice)
  const standVon = (x) => JSON.stringify([x, fehlerText.get(x.id) ?? null, x.typ === 'headphones' ? audioOutput() : null]);

  // ---- one row ----------------------------------------------------------------------------------------------------------------------------------

  async function setze(x, wert, zeile) {
    const r = await api.put(`/einstellungen/${encodeURIComponent(x.id)}`, { wert });
    if (ok(r)) { fehlerText.delete(x.id); meldung(''); } else fehlerText.set(x.id, antwortText(r.j, r.code));
    await lade();   // the answer of the server is the truth: value, source, pending state
    if (!ok(r)) ersetzeZeile(x.id, true);
  }

  const widget = async (m, x, zeile) => {
    const festwert = (text) => h('span', { klasse: 'festwert', text });
    switch (m.art) {
      case 'editor': { const z = editorZiel(m.route); return [h('a', { text: z.text, eig: { href: z.href } })]; }
      case 'abgeleitet': return [festwert(m.wert ?? '(not set)'), h('span', { klasse: 'hilfe', text: `follows ${m.von}` })];
      case 'gesperrt': return [festwert(x.typ === 'geheim' ? '(hidden)' : (m.wert ?? '(not set)'))];
      case 'schalter': return [h('input', { eig: { type: 'checkbox', checked: m.an }, attr: { 'aria-label': m.titel }, auf: { change: (e) => setze(x, e.target.checked, zeile) } })];
      case 'auswahl': {
        const s = h('select', { attr: { 'aria-label': m.titel } }, h('option', { text: m.vorgabe === null ? 'Default' : `Default (${m.vorgabe})`, eig: { value: '' } }),
          ...m.werte.map((w) => h('option', { text: w, eig: { value: w } })));
        s.value = m.wert ?? '';
        s.addEventListener('change', () => setze(x, s.value === '' ? null : s.value, zeile));
        return [s];
      }
      case 'senke': {
        const alle = await senkenHolen();
        const s = h('select', { attr: { 'aria-label': m.titel } }, h('option', { text: 'Default output of the system', eig: { value: '' } }),
          ...alle.map((k) => h('option', { text: k.standard ? `${k.titel} (system default)` : k.titel, eig: { value: k.name } })));
        if (m.wert && !alle.some((k) => k.name === m.wert)) s.append(h('option', { text: `${m.wert} (not available now)`, eig: { value: m.wert } }));
        s.value = m.wert ?? '';
        s.addEventListener('change', () => setze(x, s.value === '' ? null : s.value, zeile));
        return [s];
      }
      case 'headphones': {
        const outputs = await senkenHolen();
        const choices = headphoneChoices(headphones, outputs, audioOutput());
        const s = h('select', { attr: { 'aria-label': m.titel } }, h('option', { text: 'Automatic (outputs 3 and 4 of the audio output, if it has them; not on surround)', eig: { value: '' } }),
          h('option', { text: 'No headphones', eig: { value: 'off' } }), ...choices.map((k) => h('option', { text: k.titel, eig: { value: k.name, disabled: k.disabled } })));
        if (m.wert && m.wert !== 'off' && !headphones.some((k) => k.name === m.wert)) s.append(h('option', { text: `${m.wert} (not available now)`, eig: { value: m.wert } }));
        s.value = m.wert ?? '';
        s.addEventListener('change', () => setze(x, s.value === '' ? null : s.value, zeile));
        return [s];
      }
      case 'geheim': {
        const feld = h('input', { eig: { type: 'password', placeholder: m.gesetzt ? 'set (hidden)' : 'not set', autocomplete: 'new-password' }, attr: { 'aria-label': m.titel } });
        const knopf = h('button', { text: 'SET', eig: { type: 'button' }, auf: { click: () => { const v = feld.value; feld.value = ''; if (v !== '') setze(x, v, zeile); } } });   // cleared before the request leaves
        return [feld, knopf];
      }
      case 'pfad': {
        const feld = h('input', { eig: { type: 'text', value: m.feldWert, placeholder: m.platzhalter, spellcheck: false }, attr: { 'aria-label': m.titel } });
        const sende = () => { const v = feld.value.trim(); if (v !== m.feldWert) setze(x, v === '' ? null : v, zeile); };
        feld.addEventListener('change', sende);
        const waehle = h('button', {
          text: 'CHOOSE', eig: { type: 'button' }, auf: { click: async () => {
            const g = await waehleOrdner({ titel: m.pfadArt === 'ordner' ? 'Choose a folder' : m.pfadArt === 'programm' ? 'Choose a program' : 'Choose a file', art: m.pfadArt, host, start: '' });
            if (g) setze(x, g, zeile);
          } },
        });
        return [feld, waehle];
      }
      default: {   // text, zahl
        const feld = h('input', { eig: { type: 'text', value: m.feldWert, placeholder: m.platzhalter, spellcheck: false }, attr: { 'aria-label': m.titel, ...(m.art === 'zahl' ? { inputmode: 'decimal' } : {}) } });
        feld.addEventListener('change', () => { const v = feld.value.trim(); if (v === '') setze(x, null, zeile); else if (v !== m.feldWert) setze(x, sendeWert(x, v), zeile); });
        return [feld];
      }
    }
  };

  async function baueZeile(x) {
    const m = feldModell(x);
    const zeile = h('div', { klasse: 'zeile', attr: { 'data-id': x.id, 'data-art': m.art } });
    const w = h('div', { klasse: 'widget' }, ...(await widget(m, x, zeile)));
    const angaben = h('div', { klasse: 'angaben' }, !m.zeigeQuelle ? null : h('span', { klasse: `quelle ${m.quelle}`, text: m.quelleText, attr: { title: 'Where the value comes from: default, the settings file, or the environment the studio was started from' } }));
    if (m.ausstehend) angaben.append(h('span', { klasse: 'wartet', text: m.ausstehend === 'neustart_studio' ? 'waits for a studio restart' : 'waits for a page restart' }));
    if (m.zuruecksetzbar) angaben.append(h('button', { klasse: 'klein', text: 'RESET', eig: { type: 'button', title: m.vorgabe === null ? 'Remove the value from the file' : `Back to the default (${m.vorgabe})` }, auf: { click: () => setze(x, null, zeile) } }));
    const fehler = fehlerText.get(x.id) ?? m.fehler;
    zeile.append(
      h('div', {}, h('div', { klasse: 'titel', text: m.titel }), h('div', { klasse: 'hilfe', text: m.hilfe })),
      w,
      angaben,
      h('div', { klasse: 'sperre', text: m.gesperrt ? `Locked: ${m.gesperrt}` : '' }),
      h('div', { klasse: 'zeilenfehler', text: fehler ?? '', attr: { role: 'alert' } }),
    );
    return zeile;
  }

  async function ersetzeZeile(id, erzwinge = false) {
    const x = liste.find((y) => y.id === id), alt = zeilen.get(id);
    if (!x || !alt) return;
    const stand = standVon(x);
    if (!erzwinge && alt.stand === stand) return;
    const neu = await baueZeile(x);
    alt.el.replaceWith(neu);
    zeilen.set(id, { el: neu, stand });
  }

  // ---- the page ---------------------------------------------------------------------------------------------------------------------------------

  async function zeichne() {
    const sichtbar = abschnitte(liste, experte);
    const soll = sichtbar.flatMap((s) => s.eintraege.map((x) => x.id)).join('|');
    if (wurzel.abschnitte.dataset.soll === soll && zeilen.size) { for (const id of zeilen.keys()) await ersetzeZeile(id); return; }
    wurzel.abschnitte.dataset.soll = soll;
    wurzel.abschnitte.textContent = '';
    zeilen.clear();
    for (const s of sichtbar) {
      const sek = h('section', { klasse: 'bereich', attr: { 'data-gruppe': s.gruppe, 'aria-label': s.titel } }, h('h2', { text: s.titel }));
      for (const x of s.eintraege) {
        const z = await baueZeile(x);
        zeilen.set(x.id, { el: z, stand: standVon(x) });
        sek.append(z);
      }
      wurzel.abschnitte.append(sek);
    }
  }

  function zeichneBalken() {
    const b = balkenText(ausstehend, klingt, grundMusik);
    wurzel.balken.textContent = '';
    wurzel.balken.hidden = !b;
    if (!b) return;
    wurzel.balken.append(...[
      h('span', { klasse: 'text', text: `${b.text} (${b.anzahl} ${b.anzahl === 1 ? 'setting' : 'settings'})` }),
      h('button', { klasse: 'haupt', text: 'APPLY NOW', eig: { type: 'button', disabled: b.aus }, attr: { 'data-rolle': 'anwenden' }, auf: { click: anwenden } }),
      b.grund ? h('span', { klasse: 'grund', text: b.grund }) : null,
    ].filter(Boolean));
  }

  let grundMusik = 'music is playing: apply waits until it stops';
  async function anwenden() {
    const r = await api.post('/einstellungen/anwenden', {});
    if (!ok(r)) {
      if (r.j?.grund === 'musik_laeuft') {
        klingt = true; grundMusik = antwortText(r.j, r.code);
        zeichneBalken();
        zeit.setze(() => { klingt = false; zeichneBalken(); }, SPERRE_MS);
      } else meldung(antwortText(r.j, r.code), 'fehler');
      return;
    }
    if (r.j?.studio) meldung('The studio is restarting. This page reloads when it answers.', 'gut');
    else if (r.j?.seite) meldung('The page is restarting. It reloads when it answers.', 'gut');
    else { meldung('Nothing to apply.'); return lade(); }
    wartePulse();
  }

  async function wartePulse() {
    for (let i = 0; i < 90; i++) {
      await new Promise((f) => zeit.setze(f, 2000));
      const r = await api.get('/einstellungen');
      if (ok(r) && (r.j?.ausstehend?.neustart_studio?.length ?? 0) + (r.j?.ausstehend?.neustart_seite?.length ?? 0) === 0) { doc.defaultView?.location.reload(); return; }
    }
    meldung('The restart takes longer than expected. Reload this page to check.', 'fehler');
  }

  async function lade() {
    const r = await api.get('/einstellungen');
    if (!ok(r)) { meldung(antwortText(r.j, r.code), 'fehler'); return false; }
    liste = r.j?.eintraege ?? [];
    ausstehend = r.j?.ausstehend ?? ausstehend;
    await zeichne();
    zeichneBalken();
    return true;
  }

  const host = { holeGet: async (p) => { const r = await api.get(p); return { status: r.code, j: r.j }; } };

  function setzeExperte(an) {
    experte = an;
    wurzel.experte.checked = an;
    try { speicher.schreibe(an); } catch { /* the switch lasts for this load only */ }
    return zeichne();
  }
  wurzel.experte.addEventListener('change', () => setzeExperte(wurzel.experte.checked));
  try { experte = speicher.lies() === true; } catch { experte = false; }
  wurzel.experte.checked = experte;

  return { lade, zeichne, setzeExperte, anwenden };
}

function browserSpeicher() {
  return {
    lies() { try { return globalThis.localStorage.getItem(SPEICHER_SCHLUESSEL) === '1'; } catch { return false; } },
    schreibe(an) { try { globalThis.localStorage.setItem(SPEICHER_SCHLUESSEL, an ? '1' : '0'); } catch { /* private window or blocked storage */ } },
  };
}

async function rufe(methode, pfad, body) {
  try {
    const r = await fetch(pfad, {
      method: methode, cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    let j = null;
    try { j = await r.json(); } catch { /* an answer without a body */ }
    return { code: r.status, j };
  } catch { return { code: 0, j: null }; }
}

function boot() {
  const d = globalThis.document;
  const w = (n) => d.getElementById(`einst-${n}`);
  if (!w('abschnitte')) return;
  const seite = baueSeite({
    doc: d,
    wurzel: { abschnitte: w('abschnitte'), balken: w('balken'), meldung: w('meldung'), experte: w('experte') },
    api: { get: (p) => rufe('GET', p), put: (p, b) => rufe('PUT', p, b), post: (p, b) => rufe('POST', p, b ?? {}) },
    speicher: browserSpeicher(),
  });
  seite.lade();
  // the guided first start (?erststart=1, opened by the studio page): the guide takes the place of the settings list until it ends
  if (new URLSearchParams(globalThis.location?.search ?? '').get('erststart') === '1' && w('fuehrung')) {
    const api = { get: (p) => rufe('GET', p), put: (p, b) => rufe('PUT', p, b), post: (p, b) => rufe('POST', p, b ?? {}) };
    const f = w('fuehrung');
    d.body.classList.add('fuehrung-modus');
    f.hidden = false;
    const ende = async () => { f.hidden = true; d.body.classList.remove('fuehrung-modus'); await seite.lade(); };
    baueFuehrung({ doc: d, wurzel: f, api, fertig: ende, aktualisiere: () => seite.lade(), waehle: (a) => waehleOrdner({ ...a, host: { holeGet: async (p) => { const r = await api.get(p); return { status: r.code, j: r.j }; } } }) }).start();
  }
  d.addEventListener('visibilitychange', () => { if (!d.hidden && !d.activeElement?.matches?.('input')) seite.lade(); });
  globalThis.setInterval(() => { if (!d.hidden && !d.activeElement?.matches?.('input, select')) seite.lade(); }, 10000);
}

if (typeof globalThis.document?.getElementById === 'function') boot();
