// Broadcast page, DOM part: target list, form, live panel, test server. `baueSeite` gets everything from outside (document, containers, API, storage, clock),
// so the node tests run it on the DOM stand-in and against the real area without a browser. The boot code at the end binds it to the real page.
// A secret goes from a password field to the server once: the field is cleared before the request leaves and no element, storage entry or message holds it.
import {
  AUFNAHME_HINWEIS, KLARTEXT_WARNUNG, OBS_HINWEIS_ENTLASSEN, RECHTE_HINWEIS, anzeigeZeile, antwortText, formularZuZiel, grundText, hinweisNoetig, obsStatusText,
  quellenAntwort, seitText,
  TITEL_ZEICHEN_HINWEIS, standZeile, startMeldung, stoppMeldung, titelZeile, verlaufZeile, zeitpunktText, zielOhneAnzeige, zielZeile, zielZuFormular,
} from './model.js';
import { neuerMeter, setzeMeter } from '../bedien/meter.js';

const PEGEL_MIN = -60;
const FELDER_VORGABE = {
  name: '', typ: 'icecast', host: '', port: '8000', mount: '', sid: '', quell_benutzer: '', admin_benutzer: '', tls: false,
  format: 'mp3', kbit: '192', rate: '48000', gain_db: '0', decke_db: '-1', stream_name: '', genre: '', beschreibung: '', url: '',
};

/** The level bar of the page: the master meter (bedien/meter.js), horizontal. `setze(anteil)` moves the bar (0..1) and keeps the reading in `data-wert` and `aria-valuenow`
 *  (the node is no <meter>, so it has no value property). `wert` is the number shown to people and scripts; `rolle` the data-rolle of the node. */
function baueLevel(doc, rolle, label, min, max) {
  const m = neuerMeter({ richtung: 'waagrecht', erzeuge: (tag) => doc.createElement(tag) });
  m.knoten.dataset.rolle = rolle;
  for (const [k, v] of Object.entries({ role: 'meter', 'aria-label': label, 'aria-valuemin': String(min), 'aria-valuemax': String(max) })) m.knoten.setAttribute(k, v);
  return {
    knoten: m.knoten,
    setze(wert, anteil) { setzeMeter(m.knoten, anteil); m.knoten.dataset.wert = String(wert); m.knoten.setAttribute('aria-valuenow', String(wert)); },
  };
}

/** The element builder of both pages: tag, options (class, text, properties, role, target, attributes, listeners) and children; text never becomes markup. */
const baueElement = (doc) => (tag, o = {}, ...kinder) => {
  const e = doc.createElement(tag);
  if (o.klasse) e.className = o.klasse;
  if (o.text !== undefined) e.textContent = o.text;
  for (const [k, v] of Object.entries(o.eig ?? {})) e[k] = v;
  if (o.rolle) e.dataset.rolle = o.rolle;
  if (o.ziel) e.dataset.ziel = o.ziel;
  for (const [k, v] of Object.entries(o.attr ?? {})) e.setAttribute(k, v);
  for (const [n, f] of Object.entries(o.auf ?? {})) e.addEventListener(n, f);
  e.append(...kinder.filter(Boolean));
  return e;
};

export function baueSeite({ doc, wurzel, api, speicher, jetzt }) {
  const h = baueElement(doc);

  /** A button: label, role, target, click handler, plus extra properties (disabled) and a class. */
  const knopf = (text, rolle, ziel, auf, eig = {}, klasse) => h('button', { text, rolle, ziel, klasse, eig: { type: 'button', ...eig }, auf: { click: auf } });

  let ziele = [];
  let stand = null;
  let bearbeite = null;                       // the stored target the form edits, or null for a new one
  const loeschFrage = new Set();
  const entlassenHier = new Set();            // dismissals of this page load, kept even when the browser storage fails
  const beschaeftigt = new Set();

  const meldung = (text, art = 'info') => { wurzel.meldung.textContent = text; wurzel.meldung.className = `meldung ${art}`; };
  const fehlerMeldung = (r) => meldung(antwortText(r.j, r.code), 'fehler');
  const ok = (r) => r.code >= 200 && r.code < 300 && r.j?.ok !== false;

  const entlassen = () => {
    let alt = [];
    try { alt = speicher.lies() ?? []; } catch { alt = []; }
    return new Set([...alt, ...entlassenHier]);
  };
  const entlasse = (name) => {
    entlassenHier.add(name);
    try { speicher.schreibe([...entlassen()]); } catch { /* the dismissal lasts for this load only */ }
  };

  // ---- target list ----------------------------------------------------------------------------------------------------------------------------------

  async function speichereZiel(z, neu) {
    const r = await api.post('/sendung/ziel', { ziel: z, neu });
    if (!ok(r)) { fehlerMeldung(r); return false; }
    return true;
  }

  async function schalte(z, feld, wert) {
    if (await speichereZiel({ ...zielOhneAnzeige(z), [feld]: wert }, false)) meldung(`Target "${z.name}" saved`);
    await ladeZiele();
  }

  async function setzeGeheimnis(z, art, feld) {
    const wert = feld.value;
    if (typeof wert !== 'string' || wert === '') return;
    feld.value = '';                          // cleared before the request goes out: it stays cleared whatever the answer is
    const r = await api.post('/sendung/geheimnis', { ziel: z.name, art, wert });
    if (!ok(r)) { fehlerMeldung(r); return; }
    meldung(`${art === 'quelle' ? 'Source' : 'Admin'} password of "${z.name}" set`);
    await ladeZiele();
  }

  async function loescheGeheimnis(z, art) {
    const r = await api.post('/sendung/geheimnis/loeschen', { ziel: z.name, art });
    if (!ok(r)) { fehlerMeldung(r); return; }
    meldung(`${art === 'quelle' ? 'Source' : 'Admin'} password of "${z.name}" removed`);
    await ladeZiele();
  }

  async function testeZiel(z) {
    beschaeftigt.add(z.name);
    zeichneZiele();
    meldung(`Testing "${z.name}" with one second of silence ...`);
    const r = await api.post('/sendung/ziel/test', { name: z.name });
    beschaeftigt.delete(z.name);
    if (ok(r)) meldung(`Test of "${z.name}" passed: the server took one second of silence`, 'gut');
    else meldung(`Test of "${z.name}" failed: ${antwortText(r.j, r.code)}`, 'fehler');
    zeichneZiele();
  }

  async function loescheZiel(z) {
    loeschFrage.delete(z.name);
    const r = await api.post('/sendung/ziel/loeschen', { name: z.name });
    if (!ok(r)) { fehlerMeldung(r); zeichneZiele(); return; }
    if (bearbeite?.name === z.name) leereFormular();
    meldung(`Target "${z.name}" deleted`);
    await ladeZiele();
  }

  const schalter = (z, rolle, text, an, feld) => h('label', { klasse: 'schalter' },
    h('input', { eig: { type: 'checkbox', checked: an }, rolle, ziel: z.name, auf: { change: (e) => schalte(z, feld, e.target.checked) } }),
    h('span', { text }));

  function geheimZeile(z, p) {
    const standText = p.gesetzt ? `set${p.seit ? ` (${zeitpunktText(p.seit)})` : ''}` : 'not set';
    const feld = h('input', {
      klasse: 'wert', rolle: `geheim-wert-${p.art}`, ziel: z.name,
      eig: { type: 'password', value: '', autocomplete: 'new-password', placeholder: p.gesetzt ? 'new password' : 'password', spellcheck: false },
      attr: { 'aria-label': `${p.label} of ${z.name}` },
    });
    return h('div', { klasse: 'geheim' },
      h('span', { klasse: 'etikett', text: p.label }),
      h('span', { klasse: `stand ${p.gesetzt ? 'gesetzt' : 'fehlt'}`, text: standText, rolle: `geheim-stand-${p.art}`, ziel: z.name }),
      feld,
      knopf(p.gesetzt ? 'Change' : 'Set', `geheim-setzen-${p.art}`, z.name, () => setzeGeheimnis(z, p.art, feld)),
      knopf('Remove', `geheim-loeschen-${p.art}`, z.name, () => loescheGeheimnis(z, p.art), { disabled: !p.gesetzt }));
  }

  function zielKarte(z) {
    const r = zielZeile(z);
    const frage = loeschFrage.has(z.name);
    return h('section', { klasse: 'karte', rolle: 'zeile', ziel: z.name },
      h('div', { klasse: 'kopfzeile' },
        h('b', { klasse: 'name', text: r.name }), h('span', { klasse: 'art', text: r.art }),
        h('span', { klasse: `reichweite ${r.oeffentlich ? 'oeffentlich' : 'lokal'}`, text: r.oeffentlich ? 'public' : 'local' })),
      h('div', { klasse: 'adresse', text: r.adresse }),
      h('div', { klasse: 'profil', text: r.profil }),
      r.klartext ? h('div', { klasse: 'warnung', rolle: 'klartext', ziel: z.name, text: KLARTEXT_WARNUNG }) : null,
      h('div', { klasse: 'schalter-zeile' },
        schalter(z, 'auswahl', 'Selected for live', r.ausgewaehlt, 'ausgewaehlt'),
        schalter(z, 'agent', 'Agent may start', r.agentDarf, 'agent_darf_starten')),
      ...r.passwoerter.map((p) => geheimZeile(z, p)),
      frage
        ? h('div', { klasse: 'frage' },
          h('span', { text: `Delete "${z.name}"? Its secrets are removed with it.` }),
          knopf('Delete', 'loeschen-ja', z.name, () => loescheZiel(z), {}, 'gefahr'),
          knopf('Keep', 'loeschen-nein', z.name, () => { loeschFrage.delete(z.name); zeichneZiele(); }))
        : h('div', { klasse: 'aktionen' },
          knopf('Test target', 'testen', z.name, () => testeZiel(z), { disabled: beschaeftigt.has(z.name) }),
          knopf('Edit', 'bearbeiten', z.name, () => bearbeiteZiel(z)),
          knopf('Delete', 'loeschen', z.name, () => { loeschFrage.add(z.name); zeichneZiele(); })));
  }

  function zeichneZiele() {
    wurzel.ziele.replaceChildren(
      h('h2', { text: 'Targets' }),
      ...(ziele.length === 0 ? [h('p', { klasse: 'leer', text: 'No target yet. Add one below, or start the test server.' })] : []),
      ...ziele.map(zielKarte));
  }

  async function ladeZiele() {
    const r = await api.get('/sendung/ziele');
    if (!ok(r) || !Array.isArray(r.j?.ziele)) { fehlerMeldung(r); return; }
    ziele = r.j.ziele;
    for (const n of [...loeschFrage]) if (!ziele.some((z) => z.name === n)) loeschFrage.delete(n);
    zeichneZiele();
    zeichneLive();
  }

  // ---- form -----------------------------------------------------------------------------------------------------------------------------------------

  const felder = {};
  const feldKopf = h('h2', { text: 'Add target' });
  const eingabe = (name, etikett, o = {}) => {
    const e = h('input', {
      rolle: `feld-${name}`, attr: { 'aria-label': etikett },
      eig: { type: 'text', value: FELDER_VORGABE[name] ?? '', autocomplete: 'off', spellcheck: false, ...(o.eig ?? {}) },
    });
    felder[name] = e;
    return h('label', { klasse: `feld ${o.klasse ?? ''}`, rolle: `rahmen-${name}` }, h('span', { text: etikett }), e);
  };
  const auswahl = (name, etikett, optionen, auf) => {
    const e = h('select', { rolle: `feld-${name}`, auf: auf ? { change: auf } : {}, attr: { 'aria-label': etikett } },
      ...optionen.map(([wert, text]) => h('option', { eig: { value: wert }, text })));
    e.value = FELDER_VORGABE[name];
    felder[name] = e;
    return h('label', { klasse: 'feld', rolle: `rahmen-${name}` }, h('span', { text: etikett }), e);
  };
  const haken = (name, etikett) => {
    const e = h('input', { rolle: `feld-${name}`, eig: { type: 'checkbox', checked: false } });
    felder[name] = e;
    return h('label', { klasse: 'schalter' }, e, h('span', { text: etikett }));
  };

  const rahmen = {};
  function passeTyp() {
    const icecast = felder.typ.value === 'icecast';
    for (const n of ['mount', 'quell_benutzer']) if (rahmen[n]) rahmen[n].hidden = !icecast;
    if (rahmen.sid) rahmen.sid.hidden = icecast;
  }

  function leereFormular() {
    bearbeite = null;
    fuelleFormular(FELDER_VORGABE);
    felder.name.readOnly = false;
    feldKopf.textContent = 'Add target';
  }
  function fuelleFormular(w) {
    for (const [n, e] of Object.entries(felder)) {
      if (e.type === 'checkbox') e.checked = w[n] === true;
      else e.value = w[n] ?? '';
    }
    passeTyp();
  }
  function bearbeiteZiel(z) {
    bearbeite = z;
    fuelleFormular(zielZuFormular(z));
    felder.name.readOnly = true;                // a stored target keeps its name: the secrets and the start file are bound to it
    feldKopf.textContent = `Edit target "${z.name}"`;
    wurzel.formular.scrollIntoView?.();
  }
  function liesFormular() {
    const w = {};
    for (const [n, e] of Object.entries(felder)) w[n] = e.type === 'checkbox' ? e.checked === true : String(e.value ?? '');
    // the two owner switches live in the list and save at once: an edit keeps them as stored NOW, not as they were at the click on Edit (audit DJ-3)
    const gespeichert = bearbeite && (ziele.find((z) => z.name === bearbeite.name) ?? bearbeite);
    w.ausgewaehlt = gespeichert?.ausgewaehlt === true;
    w.agent_darf_starten = gespeichert?.agent_darf_starten === true;
    return formularZuZiel(w);
  }
  async function speichereFormular() {
    const neu = bearbeite === null;
    if (!neu) await ladeZiele();   // the switches as they are stored now, also when another window moved them (audit DJ-3)
    const z = liesFormular();
    if (!(await speichereZiel(z, neu))) return;
    meldung(`Target "${z.name}" saved`, 'gut');
    leereFormular();
    await ladeZiele();
  }

  function baueFormular() {
    const reihe = (...k) => h('div', { klasse: 'reihe' }, ...k);
    const punkt = (n, e) => { rahmen[n] = e; return e; };
    wurzel.formular.replaceChildren(
      feldKopf,
      reihe(eingabe('name', 'Name (a-z, 0-9, _ -)', { eig: { maxLength: 40 } }),
        auswahl('typ', 'Server type', [['icecast', 'Icecast'], ['shoutcast', 'Shoutcast']], passeTyp)),
      reihe(eingabe('host', 'Host'), eingabe('port', 'Port', { eig: { inputMode: 'numeric' } }), haken('tls', 'TLS')),
      reihe(punkt('mount', eingabe('mount', 'Mount (Icecast)', { eig: { placeholder: '/live.mp3' } })),
        punkt('sid', eingabe('sid', 'Stream id (Shoutcast)', { eig: { inputMode: 'numeric', placeholder: '1' } }))),
      reihe(punkt('quell_benutzer', eingabe('quell_benutzer', 'Source user', { eig: { placeholder: 'source' } })),
        eingabe('admin_benutzer', 'Admin user (optional)', { eig: { placeholder: 'admin' } })),
      h('h3', { text: 'Encoder profile' }),
      reihe(auswahl('format', 'Format', [['mp3', 'MP3'], ['aac', 'AAC'], ['opus', 'Opus']]), eingabe('kbit', 'kbit/s', { eig: { inputMode: 'numeric' } }),
        auswahl('rate', 'Sample rate', [['48000', '48 kHz'], ['44100', '44.1 kHz']]),
        eingabe('gain_db', 'Gain dB', { eig: { inputMode: 'decimal' } }), eingabe('decke_db', 'Ceiling dB', { eig: { inputMode: 'decimal' } })),
      h('h3', { text: 'Stream info (optional)' }),
      reihe(eingabe('stream_name', 'Stream name'), eingabe('genre', 'Genre')),
      reihe(eingabe('beschreibung', 'Description'), eingabe('url', 'Web address')),
      h('p', { klasse: 'notiz', text: 'Passwords are set in the list above, once the target exists. They are never shown again.' }),
      h('div', { klasse: 'aktionen' },
        h('button', { text: 'Save target', klasse: 'haupt', rolle: 'speichern', eig: { type: 'button' }, auf: { click: speichereFormular } }),
        h('button', { text: 'Clear', rolle: 'leeren', eig: { type: 'button' }, auf: { click: leereFormular } })));
    passeTyp();
  }

  // ---- live panel -----------------------------------------------------------------------------------------------------------------------------------

  const los = h('button', { text: 'Go live', klasse: 'haupt', rolle: 'los', eig: { type: 'button', disabled: true }, auf: { click: starte } });
  const stoppKnopf = knopf('Stop', 'stopp', undefined, () => stoppe(undefined), { disabled: true }, 'gefahr');
  const pegel = baueLevel(doc, 'pegel', 'Master level', PEGEL_MIN, 0);   // dBFS; the zones of the master meter are set in sendung.css
  pegel.setze(PEGEL_MIN, 0);
  const pegelText = h('span', { klasse: 'pegeltext', text: 'level –' });
  // recording alongside: the existing recorder holds the core's ring while it runs, so the hint stays next to the toggle
  const aufnahmeSchalter = h('input', { rolle: 'aufnahme', eig: { type: 'checkbox', checked: false }, attr: { 'aria-label': 'Record the master alongside' } });
  const aufnahmeHinweis = h('span', { klasse: 'notiz', rolle: 'aufnahme-hinweis', text: AUFNAHME_HINWEIS });
  const aufnahmeBox = h('div', { klasse: 'aufnahme' }, h('label', {}, aufnahmeSchalter, h('span', { text: ' Record the master alongside' })), aufnahmeHinweis);
  const statusZeile = h('p', { klasse: 'statuszeile', rolle: 'status' });
  const abgriffZeile = h('p', { klasse: 'abgriffzeile', rolle: 'abgriff' });
  const hinweisBehaelter = h('div', { klasse: 'hinweise' });
  const zeilenBehaelter = h('div', { klasse: 'zeilen' });
  const zeilen = new Map();                      // target name -> { wurzel, zustand, seit, fehler, zaehler, stoppKnopf }
  let hinweisSchluessel = null;

  function baueLive() {
    wurzel.live.replaceChildren(
      h('h2', { text: 'Live' }),
      h('div', { klasse: 'steuerung' }, los, stoppKnopf, h('span', { klasse: 'pegelrahmen' }, pegel.knoten, pegelText)),
      aufnahmeBox, hinweisBehaelter, statusZeile, abgriffZeile, zeilenBehaelter);
    zeichneLive();
  }

  const laeuft = () => stand?.laeuft === true;
  const gewaehlt = () => ziele.filter((z) => z.ausgewaehlt === true);

  async function starte() {
    los.disabled = true;
    const r = await api.post('/sendung/start', aufnahmeSchalter.checked ? { aufnahme: true } : {});
    if (ok(r)) { const m = startMeldung(r.j); meldung(m.text, m.art); } else fehlerMeldung(r);
    await aktualisiereStand();
    zeichneLive();
  }

  async function stoppe(name) {
    const r = await api.post('/sendung/stopp', name === undefined ? {} : { ziel: name });
    if (ok(r)) {
      if (name === undefined) { const m = stoppMeldung(r.j); meldung(m.text, m.art); } else meldung(`Target "${name}" stopped`);
    } else fehlerMeldung(r);
    await aktualisiereStand();
  }

  function zeichneHinweise() {
    const weg = entlassen();
    const noetig = gewaehlt().filter((z) => hinweisNoetig(z, weg)).map((z) => z.name);
    const schluessel = noetig.join('\n');
    if (schluessel === hinweisSchluessel) return;
    hinweisSchluessel = schluessel;
    hinweisBehaelter.replaceChildren(...noetig.map((n) => h('div', { klasse: 'hinweis', rolle: 'hinweis', ziel: n },
      h('span', { klasse: 'hinweis-ziel', text: `${n}: ` }), h('span', { text: RECHTE_HINWEIS }),
      h('button', { text: 'Got it', rolle: 'hinweis-weg', ziel: n, eig: { type: 'button' }, auf: { click: () => { entlasse(n); zeichneHinweise(); } } }))));
  }

  function zeile(name) {
    let z = zeilen.get(name);
    if (z) return z;
    z = {
      zustand: h('span'), seit: h('span', { klasse: 'seit' }), fehler: h('div', { klasse: 'fehler' }), zaehler: h('span', { klasse: 'zaehler' }),
      titel: h('span', { klasse: 'titel' }), hoerer: h('span', { klasse: 'hoerer', rolle: 'hoerer', ziel: name }),
      hinweis: h('div', { klasse: 'notiz', rolle: 'titel-hinweis', ziel: name, eig: { hidden: true } }),
    };
    z.stoppKnopf = h('button', { text: 'Stop', rolle: 'stopp-ziel', ziel: name, eig: { type: 'button' }, auf: { click: () => stoppe(name) } });
    z.wurzel = h('div', { klasse: 'stand-zeile', rolle: 'stand-zeile', ziel: name },
      h('div', { klasse: 'oben' }, h('b', { klasse: 'name', text: name }), z.zustand, z.seit, z.hoerer, z.zaehler, z.stoppKnopf),
      z.titel, z.hinweis, z.fehler);
    zeilen.set(name, z);
    zeilenBehaelter.append(z.wurzel);
    return z;
  }

  function setzeZeile(name, s) {
    const r = standZeile(name, s);
    const z = zeile(name);
    z.zustand.className = r.klasse;
    z.zustand.textContent = r.text;
    z.seit.textContent = r.zustand === 'live' ? seitText(r.seit, jetzt()) : '';
    const teile = [];
    if (r.abbrueche > 0) teile.push(`${r.abbrueche} dropout${r.abbrueche === 1 ? '' : 's'}`);
    if (r.kbit) teile.push(r.kbit);
    z.zaehler.textContent = teile.join(' · ');
    z.hoerer.textContent = r.hoererText ?? '';
    z.titel.textContent = r.titel ? `title: ${r.titel}` : '';
    z.hinweis.textContent = r.titelHinweis ? `Title not available: ${r.titelHinweis.text}${r.titelHinweis.detail ? ` (${r.titelHinweis.detail})` : ''}` : '';
    z.hinweis.hidden = r.titelHinweis === null;
    z.fehler.textContent = r.fehler ? `${r.fehler.grund}: ${r.fehler.text}${r.fehler.detail ? ` (${r.fehler.detail})` : ''}` : '';
    z.fehler.hidden = r.fehler === null;
    z.stoppKnopf.disabled = r.zustand === 'idle';
  }

  function zeichneLive() {
    zeichneHinweise();
    los.disabled = laeuft() || gewaehlt().length === 0;
    stoppKnopf.disabled = !laeuft();
    aufnahmeSchalter.disabled = laeuft();
    const db = Number.isFinite(stand?.pegel_db) ? stand.pegel_db : PEGEL_MIN;
    pegel.setze(Math.max(PEGEL_MIN, db), (Math.max(PEGEL_MIN, db) - PEGEL_MIN) / -PEGEL_MIN);
    pegelText.textContent = !laeuft() ? 'level –' : db <= PEGEL_MIN ? 'level: silence' : `level ${db.toFixed(1)} dBFS`;
    if (stand === null) {
      statusZeile.textContent = 'State not available: the page server does not answer.';
      abgriffZeile.textContent = '';
    } else if (!laeuft()) {
      const b = stand.beendet;
      statusZeile.textContent = b
        ? `Not broadcasting. The last broadcast ended: ${grundText(b.grund)} (${b.grund}${b.detail ? `: ${b.detail}` : ''})`
        : 'Not broadcasting.';
      abgriffZeile.textContent = '';
    } else {
      const namen = Object.keys(stand.ziele ?? {});
      statusZeile.textContent = namen.length === 0 ? 'Starting ...' : `Broadcasting ${seitText(stand.seit, jetzt())}`;
      const a = stand.abgriff ?? {};
      const teile = [];
      if (a.zustand === 'warte') teile.push('Waiting for the studio: the master is not there yet, silence is sent meanwhile.');
      if (a.hinweis) teile.push(`${grundText(a.hinweis.grund)}${a.hinweis.detail ? ` (${a.hinweis.detail})` : ''}; gaps so far: ${a.luecken ?? 0}`);
      abgriffZeile.textContent = teile.join(' ');
    }
    const aktiv = laeuft() ? Object.keys(stand.ziele ?? {}) : [];
    for (const [n, z] of [...zeilen]) if (!aktiv.includes(n)) { z.wurzel.remove(); zeilen.delete(n); }
    for (const n of aktiv) setzeZeile(n, stand.ziele[n]);
  }

  function zeigeStand(s) {
    const lief = laeuft();
    stand = s;
    zeichneLive();
    return lief !== laeuft();
  }

  async function aktualisiereStand() {
    const r = await api.get('/sendung/stand');
    const gewechselt = zeigeStand(r.code === 200 && r.j !== null ? r.j : null);
    if (gewechselt) {                            // the edit and delete rules follow the broadcast: reload the list when it starts or ends
      await ladeZiele();
      await aktualisiereVerlauf();               // and a run has just opened or closed an entry of the history
    }
  }

  // ---- title ----------------------------------------------------------------------------------------------------------------------------------------
  // The title the stream shows: the track on the open deck, a title set by hand, or the stream name. Optional: a page without the container has no panel.

  const titelAnzeige = h('p', { klasse: 'titelzeile', rolle: 'titel-zeile', text: 'Title not available' });
  const titelFeld = h('input', {
    klasse: 'wert', rolle: 'titel-feld', eig: { type: 'text', value: '', autocomplete: 'off', spellcheck: false, placeholder: 'Title set by hand' },
    attr: { 'aria-label': 'Title set by hand' },
  });
  const vorlageFeld = h('input', {
    klasse: 'wert', rolle: 'vorlage-feld', eig: { type: 'text', value: '', autocomplete: 'off', spellcheck: false }, attr: { 'aria-label': 'Title template' },
  });
  const titelFrei = h('button', {
    text: 'Use track title', rolle: 'titel-frei', eig: { type: 'button', disabled: true }, auf: { click: () => setzeTitel(null) },
  });
  let vorlageGeladen = false;                 // the template field is filled once; later polls must not overwrite what the person types

  async function setzeTitel(t) {
    const r = await api.post('/sendung/titel', { titel: t });
    if (!ok(r)) { fehlerMeldung(r); return; }
    meldung(t === null ? 'The title follows the track on air again' : 'Title set', 'gut');
    await aktualisiereTitel();
  }

  async function speichereVorlage() {
    const r = await api.post('/sendung/titel_vorlage', { vorlage: vorlageFeld.value });
    if (!ok(r)) { fehlerMeldung(r); return; }
    meldung('Template saved', 'gut');
    await aktualisiereTitel();
  }

  async function aktualisiereTitel() {
    if (!wurzel.titel) return;
    const r = await api.get('/sendung/titel');
    const t = r.code === 200 && r.j !== null ? r.j : null;
    titelAnzeige.textContent = titelZeile(t);
    titelFrei.disabled = t?.manuell !== true;
    if (t !== null && typeof t.vorlage === 'string' && !vorlageGeladen) { vorlageFeld.value = t.vorlage; vorlageGeladen = true; }
  }

  function baueTitel() {
    if (!wurzel.titel) return;
    wurzel.titel.replaceChildren(
      h('h2', { text: 'Title' }), titelAnzeige,
      h('div', { klasse: 'reihe' },
        titelFeld,
        h('button', {
          text: 'Set title', klasse: 'haupt', rolle: 'titel-setzen', eig: { type: 'button' },
          auf: { click: () => setzeTitel(titelFeld.value.trim() === '' ? null : titelFeld.value.trim()) },
        }), titelFrei),
      h('div', { klasse: 'reihe' }, vorlageFeld, knopf('Save template', 'vorlage-speichern', undefined, speichereVorlage)),
      h('p', { klasse: 'notiz', text: 'Template: {titel} is the track title, {projekt} the open project. A title set by hand is sent as typed.' }),
      h('p', { klasse: 'notiz', rolle: 'titel-zeichen-hinweis', text: TITEL_ZEICHEN_HINWEIS }));
  }

  // ---- history --------------------------------------------------------------------------------------------------------------------------------------
  // The last broadcasts, newest first, from the page server's history file. Optional like the title panel.

  const VERLAUF_ZEILEN = 30;
  const verlaufListe = h('div', { klasse: 'verlauf-liste' });

  function zeichneVerlauf(liste) {
    if (liste === null || liste.length === 0) {
      verlaufListe.replaceChildren(h('p', { klasse: 'leer', rolle: 'verlauf-leer', text: liste === null ? 'History not available' : 'No broadcasts yet' }));
      return;
    }
    verlaufListe.replaceChildren(...liste.slice(0, VERLAUF_ZEILEN).map((e) => {
      const r = verlaufZeile(e, jetzt());
      return h('div', { klasse: `verlauf-zeile${r.offen ? ' offen' : ''}`, rolle: 'verlauf-zeile', ziel: r.id },
        h('div', { klasse: 'oben' }, h('b', { text: r.zeit }), h('span', { klasse: 'dauer', text: r.laufText })),
        h('div', { klasse: 'zusatz', text: r.zusatz.join(' · ') }));
    }));
  }

  async function aktualisiereVerlauf() {
    if (!wurzel.verlauf) return;
    const r = await api.get('/sendung/verlauf');
    zeichneVerlauf(r.code === 200 && Array.isArray(r.j?.eintraege) ? r.j.eintraege : null);
  }

  function baueVerlauf() {
    if (!wurzel.verlauf) return;
    wurzel.verlauf.replaceChildren(h('h2', { text: 'History' }), verlaufListe);
  }

  // ---- OBS card -------------------------------------------------------------------------------------------------------------------------------------
  // Controls an OBS next to the studio: the connection, the scene, the OBS stream and recording, the address, the owner switch for agent starts and the
  // websocket password. Optional like the title panel. The rights hint (spec 8.4) stands beside the OBS stream start and never blocks it.

  const obsStatus = h('p', { klasse: 'statuszeile', rolle: 'obs-status', text: 'OBS state not available: the page server does not answer.' });
  const obsSzene = h('select', { rolle: 'obs-szene', eig: { disabled: true }, attr: { 'aria-label': 'OBS scene' },
    auf: { change: (e) => obsAktion('/sendung/obs/szene', { name: e.target.value }, '') } });
  const obsKnopf = (text, rolle, pfad, an, erfolg, klasse) => knopf(text, rolle, undefined, () => obsAktion(pfad, { an }, erfolg), { disabled: true }, klasse);
  const obsSendungAn = obsKnopf('Start OBS stream', 'obs-sendung-an', '/sendung/obs/sendung', true, 'OBS stream started', 'haupt');
  const obsSendungAus = obsKnopf('Stop OBS stream', 'obs-sendung-aus', '/sendung/obs/sendung', false, 'OBS stream stopped', 'gefahr');
  const obsAufnahmeAn = obsKnopf('Start OBS recording', 'obs-aufnahme-an', '/sendung/obs/aufnahme', true, 'OBS recording started');
  const obsAufnahmeAus = obsKnopf('Stop OBS recording', 'obs-aufnahme-aus', '/sendung/obs/aufnahme', false, 'OBS recording stopped');
  const obsHinweis = h('div', { klasse: 'hinweis', rolle: 'obs-hinweis' },
    h('span', { klasse: 'hinweis-ziel', text: 'OBS: ' }), h('span', { text: RECHTE_HINWEIS }),
    h('button', {
      text: 'Got it', rolle: 'obs-hinweis-weg', eig: { type: 'button' },
      auf: { click: () => { entlasse(OBS_HINWEIS_ENTLASSEN); zeichneObsHinweis(); } },
    }));
  const obsStartZeile = h('div', { klasse: 'steuerung' });
  const obsAdresse = h('input', {
    klasse: 'wert', rolle: 'obs-adresse', eig: { type: 'text', value: '', autocomplete: 'off', spellcheck: false },
    attr: { 'aria-label': 'OBS websocket address' },
  });
  const obsAgent = h('input', {
    rolle: 'obs-agent', eig: { type: 'checkbox', checked: false },
    auf: { change: (e) => obsAktion('/sendung/obs/einstellung', { agent_darf_obs_senden: e.target.checked === true }, 'OBS setting saved') },
  });
  const obsPasswort = h('input', {
    klasse: 'wert', rolle: 'obs-passwort-wert',
    eig: { type: 'password', value: '', autocomplete: 'new-password', placeholder: 'websocket password', spellcheck: false },
    attr: { 'aria-label': 'OBS websocket password' },
  });
  const obsPasswortStand = h('span', { klasse: 'stand fehlt', rolle: 'obs-passwort-stand', text: 'not set' });
  const obsPasswortWeg = knopf('Remove', 'obs-passwort-loeschen', undefined, () => loescheObsPasswort(), { disabled: true });
  const quellenAntwortFeld = h('div', { klasse: 'quellen-antwort', rolle: 'quellen-antwort' });
  let obsAdresseGeladen = false;               // the address field is filled once and after a save; later polls must not overwrite what the person types

  function zeichneObsHinweis() {
    const zeigen = !entlassen().has(OBS_HINWEIS_ENTLASSEN);
    obsStartZeile.replaceChildren(h('b', { klasse: 'name', text: 'OBS stream' }), obsSendungAn, obsSendungAus, ...(zeigen ? [obsHinweis] : []));
  }

  function zeichneObs(j) {
    const da = j?.verbunden === true;
    obsStatus.textContent = obsStatusText(j);
    obsSendungAn.disabled = !da || j.sendung?.aktiv === true;
    obsSendungAus.disabled = !da || j.sendung?.aktiv !== true;
    obsAufnahmeAn.disabled = !da || j.aufnahme?.aktiv === true;
    obsAufnahmeAus.disabled = !da || j.aufnahme?.aktiv !== true;
    const szenen = da && Array.isArray(j.szenen) ? j.szenen : [];
    obsSzene.replaceChildren(...szenen.map((n) => h('option', { eig: { value: n }, text: n })));
    obsSzene.value = da && typeof j.szene === 'string' ? j.szene : '';
    obsSzene.disabled = !da || szenen.length === 0;
    if (j !== null) {
      if (!obsAdresseGeladen && typeof j.adresse === 'string') { obsAdresse.value = j.adresse; obsAdresseGeladen = true; }
      obsAgent.checked = j.agent_darf_obs_senden === true;
      const gesetzt = j.passwort_gesetzt === true;
      obsPasswortStand.textContent = gesetzt ? 'set' : 'not set';
      obsPasswortStand.className = `stand ${gesetzt ? 'gesetzt' : 'fehlt'}`;
      obsPasswortWeg.disabled = !gesetzt;
    }
  }

  async function aktualisiereObs() {
    if (!wurzel.obs) return;
    const r = await api.get('/sendung/obs');
    zeichneObs(r.code === 200 && r.j !== null && typeof r.j === 'object' ? r.j : null);
  }

  async function obsAktion(pfad, body, erfolg) {
    const r = await api.post(pfad, body);
    if (ok(r)) { if (erfolg !== '') meldung(erfolg, 'gut'); } else fehlerMeldung(r);
    if (pfad === '/sendung/obs/einstellung' && 'adresse' in body) obsAdresseGeladen = false;
    await aktualisiereObs();
  }

  /** The virtual master source: make it (answer: the monitor for OBS and the display address) or take it away. One request at a time. */
  async function quellenAktion(pfad, erfolg) {
    if (beschaeftigt.has('quellen')) return;
    beschaeftigt.add('quellen');
    try {
      const r = await api.post(pfad);
      if (!ok(r)) {
        fehlerMeldung(r);
        quellenAntwortFeld.replaceChildren(h('p', { klasse: 'fehler', rolle: 'quellen-fehler', text: antwortText(r.j, r.code) }));
        return;
      }
      meldung(erfolg, 'gut');
      const a = pfad.endsWith('vorbereiten') ? quellenAntwort(r.j) : null;
      if (a === null) { quellenAntwortFeld.replaceChildren(); return; }
      quellenAntwortFeld.replaceChildren(
        ...a.zeilen.map((z) => h('p', { klasse: 'notiz', text: z })),
        ...(a.anzeige === null ? [] : [h('p', { klasse: 'notiz' }, h('a', {
          rolle: 'quellen-anzeige', text: a.anzeige, eig: { href: a.anzeige }, attr: { target: '_blank', rel: 'noopener' },
        }))]),
        ...(a.obsHinweis === null ? [] : [h('p', { klasse: 'fehler', rolle: 'quellen-obs-hinweis', text: a.obsHinweis })]));
    } finally { beschaeftigt.delete('quellen'); }
  }

  async function setzeObsPasswort() {
    const wert = obsPasswort.value;
    if (typeof wert !== 'string' || wert === '') return;
    obsPasswort.value = '';                    // cleared before the request goes out, like the target passwords
    const r = await api.post('/sendung/geheimnis', { art: 'obs', wert });
    if (ok(r)) meldung('OBS password set', 'gut'); else fehlerMeldung(r);
    await aktualisiereObs();
  }

  async function loescheObsPasswort() {
    const r = await api.post('/sendung/geheimnis/loeschen', { art: 'obs' });
    if (ok(r)) meldung('OBS password removed'); else fehlerMeldung(r);
    await aktualisiereObs();
  }

  function baueObs() {
    if (!wurzel.obs) return;
    wurzel.obs.replaceChildren(
      h('h2', { text: 'OBS' }), obsStatus,
      h('div', { klasse: 'steuerung' }, h('b', { klasse: 'name', text: 'Sources' }),
        knopf('Prepare sources', 'quellen-vorbereiten', undefined, () => quellenAktion('/sendung/quellen_vorbereiten', 'Sources prepared'), {}, 'haupt'),
        knopf('Remove sources', 'quellen-entfernen', undefined, () => quellenAktion('/sendung/quellen_entfernen', 'Sources removed'))),
      quellenAntwortFeld,
      h('div', { klasse: 'steuerung' }, h('label', { klasse: 'feld' }, h('span', { text: 'Scene' }), obsSzene)),
      obsStartZeile,
      h('div', { klasse: 'steuerung' }, h('b', { klasse: 'name', text: 'OBS recording' }), obsAufnahmeAn, obsAufnahmeAus),
      h('h3', { text: 'OBS connection' }),
      h('div', { klasse: 'reihe' }, h('label', { klasse: 'feld' }, h('span', { text: 'Address' }), obsAdresse),
        knopf('Save address', 'obs-adresse-speichern', undefined,
          () => obsAktion('/sendung/obs/einstellung', { adresse: obsAdresse.value.trim() }, 'OBS address saved'))),
      h('label', { klasse: 'schalter' }, obsAgent, h('span', { text: 'Agent may start the OBS stream' })),
      h('div', { klasse: 'geheim' },
        h('span', { klasse: 'etikett', text: 'Websocket password' }), obsPasswortStand, obsPasswort,
        knopf('Set', 'obs-passwort-setzen', undefined, setzeObsPasswort), obsPasswortWeg));
    zeichneObsHinweis();
  }

  // ---- test server ----------------------------------------------------------------------------------------------------------------------------------

  const serverLink = h('span', { klasse: 'server-link' });
  async function testserver(aktion) {
    const r = await api.post('/sendung/testserver', { aktion });
    if (!ok(r)) { fehlerMeldung(r); return; }
    if (aktion === 'start') {
      const url = String(r.j?.hoeren ?? '');
      serverLink.replaceChildren(h('a', {
        rolle: 'testserver-link', text: url.replace(/^https?:\/\//, ''), eig: { href: url }, attr: { target: '_blank', rel: 'noopener' },
      }));
      meldung('Test server running. The target "test" points at it; listen through the link.', 'gut');
      await ladeZiele();
    } else {
      serverLink.replaceChildren();
      meldung('Test server stopped');
    }
  }
  function baueTestserver() {
    wurzel.testserver.replaceChildren(
      h('h2', { text: 'Test server' }),
      h('p', { klasse: 'notiz', text: 'Starts a local Icecast on this machine and makes the target "test" for it. Nothing leaves the machine.' }),
      h('div', { klasse: 'aktionen' },
        h('button', { text: 'Start test server', rolle: 'testserver-start', eig: { type: 'button' }, auf: { click: () => testserver('start') } }),
        h('button', { text: 'Stop test server', rolle: 'testserver-stopp', eig: { type: 'button' }, auf: { click: () => testserver('stopp') } }), serverLink));
  }

  baueFormular();
  baueLive();
  baueTitel();
  baueVerlauf();
  baueObs();
  baueTestserver();
  zeichneZiele();
  return { ladeZiele, zeigeStand, aktualisiereStand, aktualisiereTitel, aktualisiereVerlauf, aktualisiereObs };
}

// ---- display page ---------------------------------------------------------------------------------------------------------------------------------
// The page for an OBS browser source: the title that is on air and the level of the master. It only reads GET /sendung/anzeige; it has no controls and
// holds no secret. A lost server shows an empty title and no signal at once, never an old title as if it were current.

export function baueAnzeige({ doc, wurzel, api }) {
  const h = baueElement(doc);
  const titel = h('p', { klasse: 'anzeige-titel', rolle: 'anzeige-titel' });
  const quelle = h('p', { klasse: 'anzeige-quelle', rolle: 'anzeige-quelle' });
  const pegel = baueLevel(doc, 'anzeige-pegel', 'Master level', 0, 1);
  pegel.setze(0, 0);
  const pegelText = h('span', { klasse: 'pegeltext', rolle: 'anzeige-pegeltext', text: 'no signal' });
  wurzel.replaceChildren(titel, quelle, h('div', { klasse: 'pegelrahmen' }, pegel.knoten, pegelText));

  const zeichne = (j) => {
    const z = anzeigeZeile(j);
    titel.textContent = z.titel;
    quelle.textContent = z.quelleText;
    pegel.setze(z.anteil, z.anteil);
    pegelText.textContent = z.pegelText;
    wurzel.classList.toggle('stumm', z.stumm);
  };
  async function aktualisiere() {
    const r = await api.get('/sendung/anzeige');
    zeichne(r.code === 200 ? r.j : null);
  }
  zeichne(null);
  return { aktualisiere };
}

// ---- boot: only on the real page ----------------------------------------------------------------------------------------------------------------

const SPEICHER_SCHLUESSEL = 'sendung-hinweis-entlassen';

function browserSpeicher() {
  return {
    lies() {
      try {
        const v = JSON.parse(globalThis.localStorage.getItem(SPEICHER_SCHLUESSEL) ?? '[]');
        return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
      } catch { return []; }
    },
    schreibe(liste) {
      try { globalThis.localStorage.setItem(SPEICHER_SCHLUESSEL, JSON.stringify(liste)); } catch { /* private window or blocked storage */ }
    },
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
  const w = (n) => d.getElementById(`sendung-${n}`);
  if (!w('live')) return;
  const seite = baueSeite({
    doc: d,
    wurzel: {
      live: w('live'), titel: w('titel'), verlauf: w('verlauf'), obs: w('obs'), ziele: w('ziele'), formular: w('formular'), testserver: w('testserver'),
      meldung: w('meldung'),
    },
    api: { get: (p) => rufe('GET', p), post: (p, b) => rufe('POST', p, b ?? {}) }, speicher: browserSpeicher(), jetzt: () => new Date(),
  });
  let frage = false;
  let takt = 0;
  const tick = async () => {
    if (frage || d.hidden) return;
    frage = true;
    try {
      await seite.aktualisiereStand();
      await seite.aktualisiereTitel();
      if (takt % 3 === 0) await seite.aktualisiereObs();             // every 3 s: each ask may open the lazy OBS connection
      if (takt++ % 10 === 0) await seite.aktualisiereVerlauf();     // every 10 s; a start or an end reloads it at once
    } finally { frage = false; }
  };
  seite.ladeZiele().then(tick);
  globalThis.setInterval(tick, 1000);
  d.addEventListener('visibilitychange', tick);
}

function bootAnzeige() {
  const d = globalThis.document;
  const wurzel = d.getElementById('anzeige-wurzel');
  if (!wurzel) return;
  const seite = baueAnzeige({ doc: d, wurzel, api: { get: (p) => rufe('GET', p) } });
  let frage = false;
  const tick = async () => {
    if (frage || d.hidden) return;
    frage = true;
    try { await seite.aktualisiere(); } finally { frage = false; }
  };
  tick();
  globalThis.setInterval(tick, 1000);
  d.addEventListener('visibilitychange', tick);
}

if (typeof globalThis.document?.getElementById === 'function') { boot(); bootAnzeige(); }
