// LIBRARY section, preparation line (library plan task 15): how many tracks are prepared, what the run does now, STOP / PAUSE TONIGHT / PREPARE NOW,
// the next start, and the result of last night. It reads GET /vorbereitung/stand: every 2 s while a run is active (also one that waits for silence),
// every 30 s otherwise, and stops when the line leaves the document. Rows are built with DOM calls and textContent only (a title is a file name).
// Nothing moves except what the state says: the bar is the share of prepared tracks, there is no animation of its own.
import { baueFlegePanel } from './pflege_panel.js';
export const POLL_AKTIV_MS = 2000;
export const POLL_RUHE_MS = 30000;

const zahl = (n) => Number(n).toLocaleString('en-US');
const ok2 = (r) => r.status >= 200 && r.status < 300;
const STUFE_TEXT = {
  pruefen: 'check', analyse: 'analysis', eins: 'bar one', inhalt: 'key and chords', welle_cue: 'cue waveform', welle_seite: 'page waveform',
  abschnitte: 'sections', render: 'render',
};
const GRUND_TEXT = {
  zeitlimit: 'time limit', haengt: 'hung', speicher: 'out of memory', format: 'format not supported', datei_fehlt: 'file missing', kein_ergebnis: 'no result',
};
const WARTE_TEXT = { musik: 'music is playing', kern: 'music is playing', cdj: 'a CDJ export is running', pause: 'paused' };
const nat = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const stufeText = (s) => STUFE_TEXT[s] ?? String(s ?? '');
const pad = (n) => String(n).padStart(2, '0');
const uhr = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// the next timer start: a clock time within a day, else date and time (local time)
function naechsterStart(iso, jetzt) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return null;
  const diff = d.getTime() - jetzt.getTime();
  return diff >= 0 && diff < 24 * 3600 * 1000 ? uhr(d) : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${uhr(d)}`;
}

const dauerText = (sek) => { const min = Math.round(sek / 60); return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`; };

// the detail line of the morning summary: how long the night took, how long it waited for music, the kinds of failure. Every part is optional (an
// older runner wrote only the counts); the text of a kind of failure is a reason code or the name of an exception, never a file name
function nachtZusatz(n) {
  const teile = [];
  if (Number.isFinite(n.dauer_s) && n.dauer_s > 0) teile.push(dauerText(n.dauer_s));
  if (Number.isFinite(n.pausiert_s) && n.pausiert_s >= 60) teile.push(`waited ${dauerText(n.pausiert_s)} for music`);
  const arten = n.gruende && typeof n.gruende === 'object' ? Object.entries(n.gruende).filter(([, c]) => Number.isFinite(c) && c > 0) : [];
  arten.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (arten.length) teile.push(`failed: ${arten.slice(0, 3).map(([g, c]) => `${zahl(c)} ${GRUND_TEXT[g] ?? g}`).join(', ')}`);
  return teile.length ? teile.join(' · ') : null;
}

// why the last run stopped although the queue is not empty: the runner's own safeguards (series of failed tracks, changed code), written into
// `halt` of the state file; only while no run is active, and only for the kinds it knows
function haltText(h) {
  if (!h || typeof h !== 'object') return null;
  if (h.art === 'serienfehler' && Number.isFinite(h.zahl) && h.zahl > 0) {
    const grund = GRUND_TEXT[h.grund] ?? String(h.grund ?? '');
    return `Stopped: ${zahl(h.zahl)} tracks in a row failed in ${stufeText(h.stufe)} (${grund}). They are back in the queue; the cause needs a look.`;
  }
  if (h.art === 'code_geaendert') return 'Stopped: the program was updated during the run. The next run starts with the new version.';
  return null;
}

// the texts of one state object (the answer of GET /vorbereitung/stand); pure
export function zeilenText(s, jetzt = new Date()) {
  const a = s.auftrag ?? {};
  // the base is what can run: prepared, waiting, running or failed; excluded and unreachable rows never run
  const fertig = nat(a.fertig);
  const basis = fertig + nat(a.offen) + nat(a.laeuft) + nat(a.fehler);
  // tracks without a detectable beat (ambient) are settled, not failed: they stay out of the base and are named apart
  const ohneTakt = nat(a.ohne_takt);
  const fortschritt = (basis > 0 ? `Prepared ${zahl(fertig)} of ${zahl(basis)}` : 'Nothing queued for preparation') + (ohneTakt > 0 ? ` · ${zahl(ohneTakt)} without a beat` : '');
  const balken = basis > 0 ? Math.min(1, fertig / basis) : null;
  const lauf = s.lauf && typeof s.lauf === 'object' ? s.lauf : {};
  const laeuft = s.laeuft === true;
  let modus, status;
  if (s.pause === true) { modus = 'pause'; status = 'Paused: no run starts until you resume'; }
  else if (laeuft && typeof lauf.pause_grund === 'string') { modus = 'wartet'; status = `Waiting: ${WARTE_TEXT[lauf.pause_grund] ?? lauf.pause_grund}`; }
  else if (laeuft) {
    modus = 'laeuft';
    const jetzige = Array.isArray(lauf.aktuell) ? lauf.aktuell : [];
    const teile = [jetzige.length ? `Preparing: ${jetzige[0].titel ?? ''} (${stufeText(jetzige[0].stufe)})` : 'Preparing'];
    if (jetzige.length) teile.push(`${jetzige.length} running`);
    if (typeof lauf.tempo_s_je_track === 'number' && lauf.tempo_s_je_track > 0) teile.push(`about ${(lauf.tempo_s_je_track / 60).toFixed(1)} min per track`);
    status = teile.join(' · ');
  } else {
    modus = 'bereit';
    const wann = s.timer?.naechster ? naechsterStart(s.timer.naechster, jetzt) : null;
    status = wann ? `Next run ${wann}` : 'No night run planned';
  }
  const nacht = lauf.letzte_nacht;
  const hatNacht = !laeuft && nacht && typeof nacht === 'object';
  return {
    fortschritt, balken, modus, status, aktiv: laeuft,
    letzte: hatNacht ? `Last night: ${zahl(nat(nacht.fertig))} prepared, ${zahl(nat(nacht.fehler))} failed${nat(nacht.ohne_takt) > 0 ? `, ${zahl(nat(nacht.ohne_takt))} without a beat` : ''}` : null,
    fehler: hatNacht ? nat(nacht.fehler) : 0,
    zusatz: hatNacht ? nachtZusatz(nacht) : null,
    halt: laeuft ? null : haltText(lauf.halt),
  };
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

// the line; `lade()` reads the state once, draws it and plans the next read. opt: ohneDom (tests without a document), plane / abbrechen (timer seam),
// jetzt (clock seam), nachAusblenden (the track list loads again after the health panel hid or showed tracks)
export function baueVorbereitungZeile(host, opt = {}) {
  const plane = opt.plane ?? ((fn, ms) => setTimeout(fn, ms));
  const abbrechen = opt.abbrechen ?? ((h) => clearTimeout(h));
  const jetzt = opt.jetzt ?? (() => new Date());
  const wurzel = el('div', 'b-bib-vorbereitung');
  wurzel.setAttribute('role', 'status');
  wurzel.hidden = true;
  let timer = null, z = null, fehlerOffen = false, fehlerZeilen = null;
  const pflege = baueFlegePanel(host, { ohneDom: opt.ohneDom, nachAenderung: opt.nachAusblenden });

  const nachPost = async (url, body) => {
    const r = await host.holeJson(url, body);
    if (!ok2(r) || r.j?.ok === false) host.melde(r.j?.text || `The request failed (${r.status || 'no connection'})`, true);
    await lade();
  };
  async function ladeFehler() {
    const r = await host.holeGet('/vorbereitung/fehler?max=50');
    fehlerZeilen = ok2(r) && Array.isArray(r.j?.fehler) ? { zeilen: r.j.fehler, gesamt: nat(r.j.gesamt) } : { zeilen: [], gesamt: 0 };
  }
  // RETRY: the track goes back into the queue with fresh attempts (neu) and the best priority; it runs at the next run, PREPARE NOW starts one
  async function nochmal(mid) {
    const r = await host.holeJson('/vorbereitung/auftrag', { material_ids: [mid], prioritaet: 'jetzt', neu: true });
    if (!ok2(r) || r.j?.ok === false) host.melde(r.j?.text || `The request failed (${r.status || 'no connection'})`, true);
    else host.melde('Back in the queue: it is prepared at the next run', false);
    await ladeFehler();
    await lade();
  }
  function fehlerListe() {
    const l = el('div', 'b-vorb-fehler');
    if (fehlerZeilen.zeilen.length === 0) l.append(el('div', 'b-text', 'No failed tracks'));
    for (const f of fehlerZeilen.zeilen) {
      const grund = f.grund ? (GRUND_TEXT[f.grund] ?? String(f.grund)) : 'no reason';
      const reihe = el('div', 'b-vorb-fehlzeile');
      reihe.append(el('span', 'b-text', `${f.titel || String(f.material_id ?? '').slice(0, 8)} · ${stufeText(f.stufe)} · ${grund}`));
      if (typeof f.material_id === 'string' && /^[0-9a-f]{16}$/.test(f.material_id)) {
        reihe.append(taste('RETRY', 'Put this track back into the queue with fresh attempts', () => nochmal(f.material_id)));
      }
      l.append(reihe);
    }
    if (fehlerZeilen.gesamt > fehlerZeilen.zeilen.length) l.append(el('div', 'b-zusatz', `and ${zahl(fehlerZeilen.gesamt - fehlerZeilen.zeilen.length)} more`));
    return l;
  }

  function zeichne() {
    const t = zeilenText(z, jetzt());
    const kinder = [];
    const kopf = el('div', 'b-vorb-kopf');
    kopf.append(el('span', 'b-vorb-fortschritt', t.fortschritt));
    const balken = el('div', 'b-bib-balken b-vorb-balken'), fuell = el('div', 'b-bib-fuell');
    fuell.style && (fuell.style.width = `${Math.round((t.balken ?? 0) * 100)}%`);
    balken.append(fuell);
    balken.hidden = t.balken === null;
    kinder.push(kopf, balken);
    const zeile = el('div', 'b-vorb-zeile');
    zeile.append(el('span', 'b-vorb-status', t.status));
    const knopf = (text, titel, url, body) => zeile.append(taste(text, titel, () => nachPost(url, body)));
    if (t.modus === 'laeuft' || t.modus === 'wartet') knopf('STOP', 'Stop the run now; the tracks in flight go back to the queue', '/vorbereitung/stopp', {});
    if (t.modus === 'bereit') knopf('PREPARE NOW', 'Start a run now; it works only while the studio is silent', '/vorbereitung/start', { jetzt: true });
    if (t.modus === 'pause') knopf('RESUME', 'Lift the pause: the night run may start again', '/vorbereitung/pause', { an: false });
    else knopf('PAUSE TONIGHT', 'No run starts, and a running one stops, until you resume', '/vorbereitung/pause', { an: true });
    zeile.append(taste('LIBRARY HEALTH', 'Duplicates, versions, broken and unreachable files, missing details', () => pflege.schalte()));
    kinder.push(zeile, pflege.wurzel);
    if (t.halt) {
      const h = el('div', 'b-vorb-nacht b-vorb-halt');
      h.append(el('span', 'b-vorb-letzte', t.halt));
      kinder.push(h);
    }
    if (t.letzte) {
      const n = el('div', 'b-vorb-nacht');
      n.append(el('span', 'b-vorb-letzte', t.letzte));
      if (t.zusatz) n.append(el('span', 'b-vorb-nachtzusatz', t.zusatz));
      if (t.fehler > 0) {
        n.append(taste(fehlerOffen ? 'HIDE' : 'SHOW', 'The tracks that could not be prepared, with the reason', async () => {
          fehlerOffen = !fehlerOffen;
          if (fehlerOffen) await ladeFehler();
          zeichne();
        }));
      }
      kinder.push(n);
      if (fehlerOffen && t.fehler > 0 && fehlerZeilen) kinder.push(fehlerListe());
    }
    wurzel.replaceChildren(...kinder);
  }

  async function lade() {
    if (timer !== null) { abbrechen(timer); timer = null; }
    const r = await host.holeGet('/vorbereitung/stand');
    const gut = ok2(r) && r.j?.ok === true && r.j.auftrag && typeof r.j.auftrag === 'object';
    z = gut ? r.j : null;
    wurzel.hidden = !gut;
    if (gut) zeichne();
    // the chain goes on only while the line is part of the document; tests without one pass ohneDom and get a chain only with their own timer seam
    if (opt.ohneDom ? !opt.plane : !wurzel.isConnected) return;
    timer = plane(() => { timer = null; return lade(); }, gut && z.laeuft === true ? POLL_AKTIV_MS : POLL_RUHE_MS);
  }
  return { wurzel, lade };
}

// ---- readiness filter of the track list (library plan task 20): the loaded rows are matched against /vorbereitung/stand?sha=, 200 ids per request ----
export const BEREIT_STAPEL = 200;
export const BEREIT_FILTER = [
  { id: 'alle', titel: 'ALL', hinweis: 'Show all tracks' },
  { id: 'bereit', titel: 'PREPARED', hinweis: 'Show only prepared tracks' },
  { id: 'achtung', titel: 'NEEDS ATTENTION', hinweis: 'Show only tracks whose preparation failed' },
];

// one row of the answer against a filter; a track the index does not know is neither prepared nor in need of attention
export function bereitPasst(filter, e) {
  if (filter === 'alle') return true;
  if (!e) return false;
  if (filter === 'bereit') return e.vollstaendig === true && e.kaputt !== true;
  return e.kaputt === true || e.zustand === 'fehler';
}

// the answers of all batches merged; a batch that fails (area absent, offline) adds nothing
export async function holeBereit(host, shas) {
  const aus = {};
  for (let i = 0; i < shas.length; i += BEREIT_STAPEL) {
    try {
      const r = await host.holeGet(`/vorbereitung/stand?sha=${shas.slice(i, i + BEREIT_STAPEL).join(',')}`);
      if (ok2(r) && r.j?.bereit && typeof r.j.bereit === 'object') Object.assign(aus, r.j.bereit);
    } catch { /* the rows of this batch stay unknown */ }
  }
  return aus;
}

// the rows that match; ALL returns the same list without a request
export async function filtereBereit(host, zeilen, filter) {
  if (filter === 'alle') return zeilen;
  const shas = zeilen.map((z) => z.sha).filter((s) => typeof s === 'string');
  const stand = await holeBereit(host, shas);
  return zeilen.filter((z) => bereitPasst(filter, stand[z.sha]));
}
