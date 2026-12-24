// LIBRARY section, library health panel (library plan task 21): opened from the preparation line. It reads GET /vorbereitung/pflege (the care report,
// paths already cut to the root name by the server) and shows the counts per class with their lists. Only one action exists: HIDE COPIES takes the
// extra copies of a duplicate group out of the track list and SHOW COPIES brings them back (POST /vorbereitung/ausblenden). No file is moved, no
// tag is written, nothing is deleted. Rows are built with DOM calls and textContent only (titles and paths come from the user's files).
const zahl = (n) => Number(n).toLocaleString('en-US');
const menge = (n, word) => `${zahl(n)} ${word}${n === 1 ? '' : 's'}`;
const ok2 = (r) => r.status >= 200 && r.status < 300;
const nat = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const MID = /^[0-9a-f]{16}$/;
const MAX_ZEILEN = 50;   // the report is asked for this many entries per list

// the classes in the order of the panel; `liste` names the lists of the class that are shown
export const KLASSEN_TEXT = [
  { id: 'gleicher_klang', titel: 'Same audio, different files', hinweis: 'Copies of one recording: you can hide the extra copies' },
  { id: 'gleiche_datei', titel: 'Same file at several paths', hinweis: 'One file that lies in more than one place' },
  { id: 'fassungen', titel: 'Versions', hinweis: 'One work with different audio: a version, not a duplicate' },
  { id: 'kaputt', titel: 'Broken files', hinweis: 'Files that cannot be read' },
  { id: 'ohne_angaben', titel: 'Missing details', hinweis: 'Tracks without title, artist, BPM or key' },
  { id: 'unerreichbar', titel: 'Unreachable', hinweis: 'Tracks whose files are not on this computer right now' },
  { id: 'ausgeschlossen', titel: 'Excluded', hinweis: 'Tracks left out of the preparation by the folder rules' },
];

// the count of every class (a missing one is zero); pure
export function klassenZeilen(b) {
  const z = b && typeof b.zahlen === 'object' && b.zahlen ? b.zahlen : {};
  return KLASSEN_TEXT.map((k) => ({ ...k, anzahl: nat(z[k.id]) }));
}

// the extra copies of a duplicate group (every member that is not the one to keep). `ids` are the copies hiding helps for; a copy the server marks
// `wirkt: false` sits in the same catalog row (the same work) as the kept file, the browser lists that row once, so hiding it changes nothing: it is
// only counted in `eingefaltet`. `versteckt` / `teils`: all, or some, of `ids` are on the hidden list; pure
export function gruppenZustand(g, ausgeblendet) {
  const aus = new Set(Array.isArray(ausgeblendet) ? ausgeblendet : []);
  const kopien = (g?.mitglieder ?? []).filter((m) => m && m.behalten !== true && typeof m.mid === 'string' && MID.test(m.mid));
  const ids = kopien.filter((m) => m.wirkt !== false).map((m) => m.mid);
  const n = ids.filter((m) => aus.has(m)).length;
  return { ids, eingefaltet: kopien.length - ids.length, versteckt: ids.length > 0 && n === ids.length, teils: n > 0 && n < ids.length };
}

const name = (e) => e?.titel || String(e?.mid ?? '').slice(0, 8);
const ersterPfad = (e) => (Array.isArray(e?.pfade) && e.pfade.length ? e.pfade[0] : (e?.pfad ?? ''));
const mitPfad = (...teile) => teile.filter((t) => t !== '' && t !== null && t !== undefined).join(' · ');

// the lines of one class as plain texts (not the duplicate groups, they need buttons); pure
export function listenZeilen(id, b) {
  const k = b?.[id] ?? {};
  switch (id) {
    case 'gleiche_datei':
      return [...(k.baumpaare ?? []).map((p) => mitPfad(`${p.a} and ${p.b}`, menge(nat(p.dateien), 'file'))),
        ...(k.einzeln ?? []).map((e) => (e.pfade ?? []).join(' = '))];
    case 'fassungen':
      return (k.liste ?? []).map((w) => (w.fassungen ?? []).map((f) => mitPfad(name(f), f.mix, ersterPfad(f))).join(' / '));
    case 'kaputt':
      return (k.liste ?? []).map((e) => mitPfad(name(e), e.stufe, e.grund, ersterPfad(e)));
    case 'ohne_angaben':
      return (k.liste ?? []).map((e) => mitPfad(name(e), `missing ${(e.fehlt ?? []).join(', ')}`, ersterPfad(e)));
    case 'unerreichbar':
      return (k.liste ?? []).map((e) => mitPfad(name(e), ersterPfad(e)));
    case 'ausgeschlossen':
      return (k.liste ?? []).map((e) => mitPfad(name(e), e.grund, ersterPfad(e)));
    default:
      return [];
  }
}

const el = (tag, klasse, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (text !== undefined) e.textContent = text;
  return e;
};
const taste = (text, titel, fn) => {
  const b = el('button', 'b-taste tb tb-klein', text);
  b.type = 'button'; b.title = titel;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
  return b;
};

// the panel; `schalte()` opens or closes it (opening reads the report). opt: nachAenderung (called after every HIDE or SHOW so the track list loads
// again), ohneDom (tests without a document)
export function baueFlegePanel(host, opt = {}) {
  const wurzel = el('div', 'b-bib-pflege');
  wurzel.hidden = true;
  let b = null, fehlerText = null, offen = false;
  const aufgeklappt = new Set();

  async function aendere(ids, an) {
    const r = await host.holeJson('/vorbereitung/ausblenden', { material_ids: ids, an });
    if (!ok2(r) || r.j?.ok === false) { host.melde(r.j?.text || `The request failed (${r.status || 'no connection'})`, true); return; }
    if (opt.nachAenderung) await opt.nachAenderung();
    await lade();
  }

  function gruppen(k, ausgeblendet) {
    const l = el('div', 'b-pflege-liste');
    for (const g of k.liste ?? []) {
      const z = gruppenZustand(g, ausgeblendet);
      const kopf = el('div', 'b-pflege-gruppe');
      kopf.append(el('span', 'b-text', `${zahl((g.mitglieder ?? []).length)} files with the same audio`));
      if (z.ids.length) {
        if (z.versteckt) kopf.append(taste('SHOW COPIES', 'Show the extra copies in the track list again', () => aendere(z.ids, false)));
        else kopf.append(taste('HIDE COPIES', 'Take the extra copies out of the track list; no file is touched', () => aendere(z.ids, true)));
      }
      if (z.eingefaltet) {
        kopf.append(el('span', 'b-zusatz', z.ids.length ? `${zahl(z.eingefaltet)} more: same work, one row in the track list`
          : 'Same work, one row in the track list: nothing to hide here'));
      }
      l.append(kopf);
      const aus = new Set(ausgeblendet);
      for (const m of g.mitglieder ?? []) {
        const rolle = m.behalten === true ? 'keep' : (m.wirkt === false ? 'copy, same row' : (aus.has(m.mid) ? 'hidden' : 'copy'));
        const kbit = Number.isFinite(m.kbit_s) && m.kbit_s > 0 ? `${Math.round(m.kbit_s)} kbit/s` : null;
        l.append(el('div', 'b-pflege-zeile', mitPfad(name(m), ersterPfad(m), kbit, rolle)));
      }
    }
    return l;
  }

  function zeichne() {
    const kinder = [];
    if (fehlerText) {
      kinder.push(el('div', 'b-pflege-kopf', 'Library health'), el('div', 'b-bib-hinweis', fehlerText));
      wurzel.replaceChildren(...kinder);
      return;
    }
    const ausgeblendet = Array.isArray(b.ausgeblendet) ? b.ausgeblendet.filter((m) => typeof m === 'string' && MID.test(m)) : [];
    const kopf = el('div', 'b-pflege-kopf');
    kopf.append(el('span', 'b-text', 'Library health'), el('span', 'b-zusatz', menge(nat(b.tracks), 'track')));
    if (ausgeblendet.length) {
      kopf.append(el('span', 'b-zusatz', `${zahl(ausgeblendet.length)} hidden tracks`),
        taste('SHOW ALL', 'Show every hidden track in the track list again', () => aendere(ausgeblendet, false)));
    }
    kinder.push(kopf);
    for (const k of klassenZeilen(b)) {
      const reihe = el('div', 'b-pflege-klasse');
      reihe.title = k.hinweis;
      reihe.append(el('span', 'b-pflege-zahl', zahl(k.anzahl)), el('span', 'b-text', k.titel));
      const zeilen = k.id === 'gleicher_klang' ? (b.gleicher_klang?.liste ?? []) : listenZeilen(k.id, b);
      const auf = aufgeklappt.has(k.id);
      if (zeilen.length) {
        const schalter = () => { if (auf) aufgeklappt.delete(k.id); else aufgeklappt.add(k.id); zeichne(); };
        reihe.append(taste(auf ? 'CLOSE' : 'OPEN', `The ${k.titel.toLowerCase()} in detail`, schalter));
      }
      kinder.push(reihe);
      if (auf && zeilen.length) {
        if (k.id === 'gleicher_klang') kinder.push(gruppen(b.gleicher_klang, ausgeblendet));
        else {
          const l = el('div', 'b-pflege-liste');
          for (const t of zeilen) l.append(el('div', 'b-pflege-zeile', t));
          kinder.push(l);
        }
        if (k.anzahl > zeilen.length && zeilen.length >= MAX_ZEILEN) {
          kinder.push(el('div', 'b-zusatz', `and more: the list shows the first ${zahl(MAX_ZEILEN)}`));
        }
      }
    }
    wurzel.replaceChildren(...kinder);
  }

  async function lade() {
    const r = await host.holeGet(`/vorbereitung/pflege?max=${MAX_ZEILEN}`);
    if (ok2(r) && r.j?.ok === true) { b = r.j; fehlerText = null; }
    else { b = null; fehlerText = r.j?.text || `The report could not be read (${r.status || 'no connection'})`; }
    if (offen) zeichne();
  }

  async function schalte() {
    if (offen) { offen = false; wurzel.hidden = true; wurzel.replaceChildren(); return; }
    offen = true; wurzel.hidden = false;
    wurzel.replaceChildren(el('div', 'b-zusatz', 'Reading the library (a few seconds) ...'));
    await lade();
  }
  return { wurzel, lade, schalte };
}
